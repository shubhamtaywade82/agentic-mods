// scripts/lib/vendored-plugins.mjs
//
// The vendored Kit plugin check (ADR-ECO-003: the Kit owns the source; this repository only
// distributes it). The pin in plugins/PROVENANCE.json names a released Kit version AND the
// commit it must resolve to, and the vendored copy must equal the Kit's files at that commit
// byte for byte. There is no normalisation: the copy is never restyled, so any difference is
// drift. Every failure to read the source is itself a problem (fail closed).
//
// Two sources share one interface ({ resolveRelease, head, filesFor }):
//   githubSource(token)  the GitHub REST API (CI release gate; the Kit repository is public)
//   dirSource(dir)       a local Kit checkout, read from git objects, never the working tree

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const KIT = 'shubhamtaywade82/agentic-sdlc-kit'
const RELEASE = /^v\d+\.\d+\.\d+$/
const SHA = /^[0-9a-f]{40}$/
const MANIFESTS = ['.claude-plugin/plugin.json', '.claude-plugin/capabilities.json']

export const sha256 = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`

/** The pin must be a released version tag plus the full commit it names. */
export function pinProblems(provenance) {
  const problems = []
  if (typeof provenance.release !== 'string' || !RELEASE.test(provenance.release)) {
    problems.push(
      `PROVENANCE.json "release" must be a Kit release tag like v2.2.0, got ${JSON.stringify(provenance.release)}`,
    )
  }
  if (typeof provenance.commit !== 'string' || !SHA.test(provenance.commit)) {
    problems.push(
      `PROVENANCE.json "commit" must be a full 40-hex SHA, got ${JSON.stringify(provenance.commit)}`,
    )
  }
  return problems
}

export function isExcluded(rel, excluded) {
  return excluded.some((rule) => rel === rule || rel.startsWith(`${rule}/`))
}

/** Missing, extra and byte-different files between the Kit source and the vendored copy. */
export function fileSetProblems(name, source, vendored) {
  const problems = []
  for (const rel of [...source.keys()].sort()) {
    const copy = vendored.get(rel)
    if (copy === undefined) problems.push(`missing vendored file: ${name}/${rel}`)
    else if (!copy.equals(source.get(rel))) problems.push(`content drift: ${name}/${rel}`)
  }
  for (const rel of [...vendored.keys()].sort()) {
    if (!source.has(rel)) problems.push(`extra vendored file: ${name}/${rel} (not in the Kit)`)
  }
  return problems
}

/** Vendored files that differ from the sha256 snapshot recorded in PROVENANCE.json. */
export function snapshotProblems(name, recorded, vendored) {
  const problems = []
  for (const [rel, buf] of vendored) {
    if (recorded[rel] === undefined) problems.push(`unrecorded vendored file: ${name}/${rel}`)
    else if (recorded[rel] !== sha256(buf)) {
      problems.push(`vendored file was hand-modified: ${name}/${rel} differs from its snapshot`)
    }
  }
  for (const rel of Object.keys(recorded)) {
    if (!vendored.has(rel)) problems.push(`recorded file missing from the tree: ${name}/${rel}`)
  }
  return problems
}

function versionIn(buf) {
  if (buf === undefined) return undefined
  try {
    return JSON.parse(buf.toString('utf8')).version
  } catch {
    return undefined
  }
}

/** plugin.json, capabilities.json and the marketplace entry must carry one version. */
export function versionProblems(name, vendored, marketplaceVersion) {
  const [plugin, capabilities] = MANIFESTS.map((rel) => versionIn(vendored.get(rel)))
  const problems = []
  if (typeof plugin !== 'string') problems.push(`${name}: plugin.json has no version`)
  if (capabilities !== plugin) {
    problems.push(`${name}: capabilities.json says ${capabilities} but plugin.json says ${plugin}`)
  }
  if (marketplaceVersion !== plugin) {
    problems.push(
      `${name}: marketplace.json lists ${marketplaceVersion} but plugin.json says ${plugin}`,
    )
  }
  return problems
}

async function releaseProblems(provenance, source) {
  const { release, commit } = provenance
  const resolved = await source.resolveRelease(release)
  const problems = []
  if (resolved !== commit) {
    problems.push(`Kit release ${release} resolves to ${resolved}, not the pinned ${commit}`)
  }
  const head = await source.head()
  if (head !== undefined && head !== commit) {
    problems.push(`the Kit checkout is at ${head}, not the pinned ${commit}`)
  }
  return problems
}

async function pluginProblems(ctx, name) {
  const { provenance, source, readVendored, marketplace } = ctx
  const excluded = provenance.excluded ?? []
  const all = await source.filesFor(provenance.commit, name)
  const kit = new Map([...all].filter(([rel]) => !isExcluded(rel, excluded)))
  if (kit.size === 0) return [`the Kit has no files for plugin ${name} at the pin`]
  const vendored = await readVendored(name)
  const recorded = provenance.pluginSnapshots?.[name]?.files ?? {}
  const listed = marketplace.plugins?.find((p) => p.name === name)?.version
  return [
    ...fileSetProblems(name, kit, vendored),
    ...snapshotProblems(name, recorded, vendored),
    ...versionProblems(name, vendored, listed),
  ]
}

/** Every problem with the vendored copy; [] only when the whole gate passes. */
export async function verify(ctx) {
  const pinned = pinProblems(ctx.provenance)
  if (pinned.length > 0) return pinned
  try {
    const problems = await releaseProblems(ctx.provenance, ctx.source)
    for (const name of ctx.provenance.plugins ?? []) {
      problems.push(...(await pluginProblems(ctx, name)))
    }
    return problems
  } catch (err) {
    return [`could not read the Kit source, failing closed: ${err.message ?? String(err)}`]
  }
}

/** A local Kit checkout. Reads git objects at the commit, so working-tree edits cannot leak in. */
export function dirSource(dir) {
  const git = (...args) =>
    execFileSync('git', ['-C', dir, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    })
  return {
    async resolveRelease(release) {
      try {
        return git('rev-parse', '--verify', `refs/tags/${release}^{commit}`).toString().trim()
      } catch {
        throw new Error(`Kit release tag ${release} not found in ${dir}`)
      }
    },
    async head() {
      return git('rev-parse', 'HEAD').toString().trim()
    },
    async filesFor(commit, name) {
      const prefix = `plugins/${name}/`
      const listing = git('ls-tree', '-r', '-z', commit, '--', prefix).toString()
      const files = new Map()
      for (const entry of listing.split('\0').filter(Boolean)) {
        const [meta, file] = entry.split('\t')
        const [, type, object] = meta.split(' ')
        if (type === 'blob') files.set(file.slice(prefix.length), git('cat-file', 'blob', object))
      }
      return files
    },
  }
}

/** The Kit on GitHub. Blobs are fetched by object id, so the bytes are exact. */
export function githubSource(token, fetchImpl = globalThis.fetch) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
  const api = async (pathname) => {
    const res = await fetchImpl(`https://api.github.com/repos/${KIT}${pathname}`, { headers })
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${pathname}`)
    return res.json()
  }
  return {
    async resolveRelease(release) {
      const ref = await api(`/git/ref/tags/${encodeURIComponent(release)}`)
      if (ref.object.type === 'commit') return ref.object.sha
      const tag = await api(`/git/tags/${ref.object.sha}`)
      if (tag.object.type !== 'commit') throw new Error(`tag ${release} does not name a commit`)
      return tag.object.sha
    },
    async head() {
      return undefined
    },
    async filesFor(commit, name) {
      const tree = await api(`/git/trees/${commit}?recursive=1`)
      if (tree.truncated) throw new Error('the Kit tree was truncated by the API')
      const prefix = `plugins/${name}/`
      const files = new Map()
      for (const node of tree.tree.filter((n) => n.type === 'blob' && n.path.startsWith(prefix))) {
        const blob = await api(`/git/blobs/${node.sha}`)
        files.set(node.path.slice(prefix.length), Buffer.from(blob.content, 'base64'))
      }
      return files
    },
  }
}

async function listFiles(dir) {
  const out = []
  const walk = async (current) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else out.push(path.relative(dir, full).split(path.sep).join('/'))
    }
  }
  await walk(dir)
  return out.sort()
}

/** The vendored copy of one plugin as rel -> bytes; an absent directory reads as empty. */
export async function readVendoredDir(root, name) {
  const dir = path.join(root, 'plugins', name)
  const rels = await listFiles(dir).catch(() => [])
  const files = new Map()
  for (const rel of rels) files.set(rel, await readFile(path.join(dir, rel)))
  return files
}

/** Replaces one plugin's vendored directory with exactly the given files. */
export async function writeVendoredDir(root, name, files) {
  const dir = path.join(root, 'plugins', name)
  await rm(dir, { recursive: true, force: true })
  await writeFiles(dir, files)
}

/** Writes rel -> bytes under dir, creating parent directories. */
export async function writeFiles(dir, files) {
  for (const [rel, buf] of files) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
    await writeFile(path.join(dir, rel), buf)
  }
}
