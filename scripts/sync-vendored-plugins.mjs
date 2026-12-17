#!/usr/bin/env node
// scripts/sync-vendored-plugins.mjs
//
// Vendored Kit plugin provenance check and deliberate updater (ADR-ECO-003 in the Kit; plan
// section E2, ticket MOD-002). The four plugins under plugins/ are copies of the Agentic SDLC
// Kit's plugins at one released Kit version. plugins/PROVENANCE.json pins both the release tag
// and the commit it must resolve to; nothing is compared against "latest" or a branch.
//
//   check (default)             fail unless: the release tag resolves to the pinned commit, every
//                               vendored file is byte-identical to the Kit's file at that commit
//                               (after the documented exclusions), no file is missing or extra,
//                               each file matches its recorded sha256 snapshot, and plugin.json,
//                               capabilities.json and the marketplace entry agree on the version.
//   --update <vX.Y.Z>           move the pin to a Kit release: copy its files verbatim, remove
//                               files the Kit no longer ships, refresh the snapshot. Run
//                               `pnpm registry` afterwards so the marketplace picks up versions.
//   --source-dir <kit checkout> read the Kit from a local clone (git objects, not the working
//                               tree) instead of the GitHub API; with check, the clone's HEAD
//                               must also be the pinned commit.
//   --overlay <kit checkout>    replace the clone's shipped plugin files with the vendored copy
//                               (Kit-only files such as tests stay), so the Kit's own test suite
//                               runs against exactly the bytes this repository distributes. CI
//                               only; `git status` in the clone then shows any difference.
//
// Environment: GH_TOKEN for the GitHub source (the workflow's github.token is enough; the Kit
// repository is public). No npm dependencies. Any read failure fails the check (fail closed).

import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  dirSource,
  githubSource,
  isExcluded,
  pinProblems,
  readVendoredDir,
  sha256,
  verify,
  writeFiles,
  writeVendoredDir,
} from './lib/vendored-plugins.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PROVENANCE_PATH = path.join(ROOT, 'plugins', 'PROVENANCE.json')
const MARKETPLACE_PATH = path.join(ROOT, '.claude-plugin', 'marketplace.json')

function option(args, flag) {
  const i = args.indexOf(flag)
  if (i === -1) return undefined
  const value = args[i + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
  return value
}

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))

async function overlay(provenance, kitDir) {
  const kit = dirSource(kitDir)
  const head = await kit.head()
  for (const name of provenance.plugins) {
    const vendored = await readVendoredDir(ROOT, name)
    if (vendored.size === 0) throw new Error(`no vendored files for ${name}`)
    const shipped = [...(await kit.filesFor(head, name)).keys()].filter(
      (rel) => !isExcluded(rel, provenance.excluded ?? []),
    )
    const pluginDir = path.join(kitDir, 'plugins', name)
    for (const rel of shipped) await rm(path.join(pluginDir, rel), { force: true })
    await writeFiles(pluginDir, vendored)
    console.log(
      `overlaid ${name}: ${vendored.size} vendored files over ${shipped.length} Kit files`,
    )
  }
}

async function update(provenance, source, release) {
  const commit = await source.resolveRelease(release)
  const next = { ...provenance, release, commit, pluginSnapshots: {} }
  delete next.normalisation
  for (const name of provenance.plugins) {
    const all = await source.filesFor(commit, name)
    const kept = new Map([...all].filter(([rel]) => !isExcluded(rel, provenance.excluded ?? [])))
    if (kept.size === 0) throw new Error(`the Kit has no files for plugin ${name} at ${release}`)
    await writeVendoredDir(ROOT, name, kept)
    const files = Object.fromEntries([...kept].map(([rel, buf]) => [rel, sha256(buf)]))
    next.pluginSnapshots[name] = { sourcePath: `plugins/${name}`, files }
    console.log(`vendored ${name}: ${kept.size} files from ${release} (${commit.slice(0, 10)})`)
  }
  next.generatedAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  pinProblems(next).forEach((p) => console.error(`::error::${p}`))
  await writeFile(PROVENANCE_PATH, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`pin moved to ${release} = ${commit}; now run \`pnpm registry\` and review the diff`)
}

async function main(args) {
  const sourceDir = option(args, '--source-dir')
  const release = option(args, '--update')
  const overlayDir = option(args, '--overlay')
  if (overlayDir !== undefined)
    return overlay(await readJson(PROVENANCE_PATH), path.resolve(overlayDir))
  const source = sourceDir
    ? dirSource(path.resolve(sourceDir))
    : githubSource(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '')
  const provenance = await readJson(PROVENANCE_PATH)
  if (release !== undefined) return update(provenance, source, release)

  const problems = await verify({
    provenance,
    source,
    readVendored: (name) => readVendoredDir(ROOT, name),
    marketplace: await readJson(MARKETPLACE_PATH),
  })
  if (problems.length > 0) {
    problems.forEach((p) => console.error(`::error::${p}`))
    console.error(
      `vendored-plugin provenance check FAILED (${problems.length} problem(s)); move the pin ` +
        'deliberately with: node scripts/sync-vendored-plugins.mjs --update <kit release tag>',
    )
    process.exitCode = 1
    return
  }
  console.log(
    `vendored-plugin provenance OK: ${provenance.plugins.length} plugins are byte-identical to ` +
      `Kit ${provenance.release} (${provenance.commit.slice(0, 10)}); snapshot and versions agree`,
  )
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`::error::${err.message ?? String(err)}`)
  process.exitCode = 1
})
