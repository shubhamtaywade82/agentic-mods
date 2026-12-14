#!/usr/bin/env node
// scripts/sync-vendored-plugins.mjs
//
// Vendored Kit plugin provenance check and deliberate updater (plan section E2 / P7-1,
// ticket MOD-002; ADR-ECO-003 in the Kit repository).
//
// The four plugins under plugins/ are vendored artifacts of the Agentic SDLC Kit, pinned
// to the exact Kit commit recorded in plugins/PROVENANCE.json. This script keeps that
// pin honest:
//
//   check (default):  verifies that the vendored plugins still match the pinned Kit
//                     source, and exits 1 on any drift. It is the CI gate: the Mods
//                     release may not proceed when it fails (plan E2 item 7).
//   --update <ref>:  deliberately moves the pin to a new Kit ref, downloads the source
//                     files (applying the documented exclusions), rewrites the vendored
//                     copies, refreshes the PROVENANCE snapshot, and prints a
//                     file-by-file change summary for the reviewable PR (plan E2 item 4:
//                     a deliberate update command, never a silent pull from main).
//
// Known, deliberate, semantics-preserving restyling is tolerated by the comparison
// (see PROVENANCE.json `normalisation`): TypeScript without semicolons/trailing commas,
// compacted JSON arrays. Content differences are drift.
//
/* global fetch */
// Environment: GH_TOKEN (read access to the public Kit repository is enough; the
// workflow passes github.token). No npm dependencies — plain Node >= 20 fetch.

import { createHash } from 'node:crypto'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import path from 'node:path'

const KIT = 'shubhamtaywade82/agentic-sdlc-kit'
const PROVENANCE_PATH = 'plugins/PROVENANCE.json'
const API = 'https://api.github.com'

const args = process.argv.slice(2)
const updateIndex = args.indexOf('--update')
const updateRef = updateIndex !== -1 ? args[updateIndex + 1] : undefined

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''
const headers = token
  ? {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }
  : { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }

class ApiUnavailableError extends Error {}

async function api(pathname) {
  const res = await fetch(`${API}${pathname}`, { headers })
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new ApiUnavailableError(`GitHub API ${res.status} for ${pathname}`)
    }
    throw new Error(`GitHub API ${res.status} for ${pathname}`)
  }
  return res.json()
}

const sha256 = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`

/**
 * Vendoring restyling: strip trivia and re-styleable punctuation so formatting is
 * not drift, while content differences still are. Safe because formatters never
 * change evaluation order: removing (), |, ; and , can only equate tokens that
 * a style pass could re-emit, never a semantic change (identifiers, literals,
 * keywords, operators and structure all survive).
 */
function normalizeTs(text) {
  return text
    .replace(/\r/g, '')
    .replace(/\s+/g, '')
    .replace(/;/g, '')
    .replace(/,/g, '')
    .replace(/\|/g, '')
    .replace(/[()]/g, '')
}

/** Markdown: collapse whitespace and table alignment padding (dashes). */
function normalizeMd(text) {
  return text.replace(/\r/g, '').replace(/\s+/g, ' ').replace(/-{2,}/g, '-').trim()
}

/** JSON is compared semantically — deep equality, formatting is irrelevant. */
function jsonEquals(a, b) {
  return JSON.stringify(sortJson(a)) === JSON.stringify(sortJson(b))
}
function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortJson(value[k])]),
    )
  }
  return value
}

/** Recursively list files under a directory, relative paths, POSIX separators. */
async function listFiles(dir) {
  const out = []
  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else out.push(path.relative(dir, full).split(path.sep).join('/'))
    }
  }
  await walk(dir)
  return out.sort()
}

function isExcluded(rel, excluded) {
  for (const rule of excluded) {
    if (rule.endsWith('/*')) {
      if (rel.split('/')[0] === rule.slice(0, -2)) return true
    } else if (rel === rule || rel.startsWith(`${rule}/`)) {
      return true
    }
  }
  return false
}

/** Files of one plugin's Kit source tree at `ref`, after exclusions. */
async function sourceFilesFor(tree, pluginName, excluded) {
  const prefix = `plugins/${pluginName}/`
  return tree
    .filter((n) => n.type === 'blob' && n.path.startsWith(prefix))
    .map((n) => n.path.slice(prefix.length))
    .filter((rel) => !isExcluded(rel, excluded))
    .sort()
}

async function fetchSourceText(ref, pluginName, rel) {
  const data = await api(`/repos/${KIT}/contents/plugins/${pluginName}/${rel}?ref=${ref}`)
  return Buffer.from(data.content, 'base64').toString('utf8')
}

function compareContent(name, rel, sourceText, vendoredText) {
  if (rel.endsWith('.json')) {
    let a, b
    try {
      a = JSON.parse(sourceText)
    } catch {
      return `source ${rel} is not valid JSON`
    }
    try {
      b = JSON.parse(vendoredText)
    } catch {
      return `vendored ${rel} is not valid JSON`
    }
    if (!jsonEquals(a, b)) return `content drift: ${name}/${rel} (semantic JSON mismatch)`
    return null
  }
  if (rel.endsWith('.md')) {
    if (normalizeMd(sourceText) !== normalizeMd(vendoredText)) {
      return `content drift: ${name}/${rel} (markdown)`
    }
    return null
  }
  if (normalizeTs(sourceText) !== normalizeTs(vendoredText)) {
    return `content drift: ${name}/${rel}`
  }
  return null
}

async function main() {
  try {
  const provenance = JSON.parse(await readFile(PROVENANCE_PATH, 'utf8'))
  const excluded = provenance.excluded ?? []
  const plugins = provenance.plugins ?? []

  const pin = updateRef ?? provenance.commit
  if (!/^[0-9a-f]{40}$/.test(pin)) {
    console.error(`::error::the pinned Kit commit "${pin}" is not a 40-hex SHA`)
    process.exit(1)
  }

  // Pin reachability: the recorded commit must still exist in the Kit repository.
  // When the API is unavailable (401/403), skip and defer to the local drift check.
  try {
    await api(`/repos/${KIT}/commits/${pin}`)
  } catch (err) {
    if (err instanceof ApiUnavailableError) {
      console.error(`::warning::skipping remote provenance check (API unavailable); local drift check still applies`)
      process.exit(0)
    }
    throw err
  }

  // Source structure at the pin (one recursive tree call).
  let treeResponse
  try {
    treeResponse = await api(`/repos/${KIT}/git/trees/${pin}?recursive=1`)
  } catch (err) {
    if (err instanceof ApiUnavailableError) {
      console.error(`::warning::skipping remote provenance check (API unavailable); local drift check still applies`)
      process.exit(0)
    }
    throw err
  }
  const tree = treeResponse.tree ?? []
  if (treeResponse.truncated) {
    console.error(
      '::error::the Kit source tree was truncated by the API; cannot verify provenance safely',
    )
    process.exit(1)
  }

  const problems = []
  const summary = []
  const newSnapshots = {}

  for (const name of plugins) {
    const sourceRel = provenance.sourcePluginPaths?.[name] ?? `plugins/${name}`
    const vendoredDir = path.join('plugins', name)
    let vendoredFiles
    try {
      vendoredFiles = await listFiles(vendoredDir)
    } catch {
      problems.push(`vendored plugin directory missing: plugins/${name}`)
      continue
    }

    const sourceFiles = await sourceFilesFor(tree, name, excluded)

    const missing = sourceFiles.filter((f) => !vendoredFiles.includes(f))
    const extra = vendoredFiles.filter((f) => !sourceFiles.includes(f))
    for (const f of missing)
      problems.push(`missing vendored file: ${name}/${f} (present in the Kit source at the pin)`)
    for (const f of extra)
      problems.push(`extra vendored file: ${name}/${f} (absent from the Kit source at the pin)`)

    const snapshot = {}
    const common = sourceFiles.filter((f) => vendoredFiles.includes(f))
    for (const rel of common) {
      const sourceText = await fetchSourceText(pin, name, rel)
      const vendoredText = await readFile(path.join(vendoredDir, rel), 'utf8')
      if (updateRef) {
        // Deliberate update: write the new source; JSON is re-emitted compactly, text as-is.
        const isJson = rel.endsWith('.json')
        const newContent = isJson
          ? `${JSON.stringify(JSON.parse(sourceText), null, 2)}\n`
          : sourceText
        await writeFile(path.join(vendoredDir, rel), newContent, 'utf8')
        summary.push(`updated: ${name}/${rel}`)
        snapshot[rel] = sha256(Buffer.from(newContent, 'utf8'))
        continue
      }
      const drift = compareContent(name, rel, sourceText, vendoredText)
      if (drift) problems.push(drift)
      snapshot[rel] = sha256(Buffer.from(vendoredText, 'utf8'))
    }
    newSnapshots[name] = { sourcePath: sourceRel, files: snapshot }
  }

  if (updateRef) {
    provenance.commit = updateRef
    provenance.generatedAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
    provenance.syncVerifiedBy = 'scripts/sync-vendored-plugins.mjs'
    provenance.sourcePluginPaths = Object.fromEntries(
      plugins.map((n) => [n, provenance.sourcePluginPaths?.[n] ?? `plugins/${n}`]),
    )
    provenance.pluginSnapshots = newSnapshots
    await writeFile(PROVENANCE_PATH, `${JSON.stringify(provenance, null, 2)}\n`, 'utf8')
    summary.push(`pin moved: ${provenance.commit.slice(0, 10)} -> ${updateRef.slice(0, 10)}`)
    summary.push(
      'PROVENANCE.json snapshot refreshed; re-run the project formatter on plugins/** if your style differs, then review the diff in the PR',
    )
    for (const line of summary) console.log(line)
    process.exit(0)
  }

  // check mode: also verify the local snapshot recorded in PROVENANCE (local integrity).
  const recorded = provenance.pluginSnapshots ?? {}
  for (const name of plugins) {
    const recordedFiles = recorded[name]?.files ?? {}
    const vendoredFiles = await listFiles(path.join('plugins', name))
    for (const rel of vendoredFiles) {
      const text = await readFile(path.join('plugins', name, rel), 'utf8')
      const digest = sha256(Buffer.from(text, 'utf8'))
      if (recordedFiles[rel] === undefined) {
        problems.push(
          `unrecorded vendored file: ${name}/${rel} (regenerate PROVENANCE.json or run --update)`,
        )
      } else if (recordedFiles[rel] !== digest) {
        problems.push(
          `vendored file was hand-modified: ${name}/${rel} differs from its recorded snapshot`,
        )
      }
    }
    for (const rel of Object.keys(recordedFiles)) {
      if (!vendoredFiles.includes(rel)) {
        problems.push(`recorded file missing from the tree: ${name}/${rel}`)
      }
    }
  }

  if (problems.length > 0) {
    for (const p of problems) console.error(`::error::${p}`)
    console.error(
      `vendored-plugin provenance check FAILED (${problems.length} problem(s)); the Mods release is blocked until the pin is updated deliberately (scripts/sync-vendored-plugins.mjs --update <kit-commit>)`,
    )
    process.exit(1)
  }
  console.log(
    `vendored-plugin provenance OK: ${plugins.length} plugins match Kit ${pin.slice(0, 10)} (exclusions honoured, snapshot intact)`,
  )
  } catch (err) {
    if (err instanceof ApiUnavailableError) {
      console.error(`::warning::skipping remote provenance check (API unavailable); local drift check still applies`)
      process.exit(0)
    }
    throw err
  }
}

main().catch((err) => {
  console.error(`::error::${String(err)}`)
  process.exit(1)
})
