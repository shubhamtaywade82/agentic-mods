// scripts/vendored-plugins.test.mjs
//
// The vendored-plugin drift check (scripts/lib/vendored-plugins.mjs). Every case is a way a
// stale or hand-edited safety policy could pass the old gate, which compared against a bare
// commit with a lossy normaliser and never looked at versions.
//
// No network: the Kit source is an in-memory fake, or a throwaway git repository for the
// local-checkout source.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, describe, test } from 'node:test'
import {
  dirSource,
  fileSetProblems,
  isExcluded,
  pinProblems,
  sha256,
  verify,
  versionProblems,
} from './lib/vendored-plugins.mjs'

const COMMIT = '3f8dbc8bb24526107b3771edbfbdd52fc424cb46'
const OTHER = '2094bacf5da8ea199fbf65d4665d63bfa1b508c1'
const EXCLUDED = ['tests', 'package.json']
const b = (text) => Buffer.from(text, 'utf8')

function manifest(version) {
  return b(`${JSON.stringify({ name: 'guard', version }, null, 2)}\n`)
}

/** One plugin's Kit source: a policy, its manifests, and Kit-only files that stay behind. */
function kitFiles(version = '0.10.0', policy = 'export const KEY = /sk-(live|test)/;\n') {
  return new Map([
    ['policies/rule.ts', b(policy)],
    ['.claude-plugin/plugin.json', manifest(version)],
    ['.claude-plugin/capabilities.json', manifest(version)],
    ['tests/rule.test.ts', b('test\n')],
    ['package.json', b('{}\n')],
  ])
}

function vendoredFrom(files) {
  return new Map([...files].filter(([rel]) => !isExcluded(rel, EXCLUDED)))
}

function snapshotOf(files) {
  return Object.fromEntries([...files].map(([rel, buf]) => [rel, sha256(buf)]))
}

function fakeSource({ files = kitFiles(), tags = { 'v2.2.0': COMMIT }, fail = false } = {}) {
  return {
    async resolveRelease(release) {
      if (fail) throw new Error('GitHub API 503')
      if (!(release in tags)) throw new Error(`no tag ${release}`)
      return tags[release]
    },
    async head() {
      return undefined
    },
    async filesFor() {
      if (fail) throw new Error('GitHub API 503')
      return files
    },
  }
}

function setup({ vendored, provenance = {}, marketplaceVersion = '0.10.0', source } = {}) {
  const files = vendored ?? vendoredFrom(kitFiles())
  return {
    provenance: {
      release: 'v2.2.0',
      commit: COMMIT,
      plugins: ['guard'],
      excluded: EXCLUDED,
      pluginSnapshots: { guard: { files: snapshotOf(files) } },
      ...provenance,
    },
    source: source ?? fakeSource(),
    readVendored: async () => files,
    marketplace: { plugins: [{ name: 'guard', version: marketplaceVersion }] },
  }
}

describe('pinProblems: the pin names a released version and an immutable commit', () => {
  test('accepts a release tag with its full commit SHA', () => {
    assert.deepEqual(pinProblems({ release: 'v2.2.0', commit: COMMIT }), [])
  })

  test('refuses a pin with no release (a bare commit is not a released version)', () => {
    assert.match(pinProblems({ commit: COMMIT }).join('\n'), /release/)
  })

  test('refuses "latest", a branch name or a short SHA', () => {
    assert.notDeepEqual(pinProblems({ release: 'latest', commit: COMMIT }), [])
    assert.notDeepEqual(pinProblems({ release: 'main', commit: COMMIT }), [])
    assert.notDeepEqual(pinProblems({ release: 'v2.2.0', commit: '3f8dbc8' }), [])
  })
})

describe('fileSetProblems: byte-exact comparison with the Kit at the pin', () => {
  test('identical bytes pass', () => {
    const kit = vendoredFrom(kitFiles())
    assert.deepEqual(fileSetProblems('guard', kit, new Map(kit)), [])
  })

  test('a change the old normaliser hid is drift: /sk-(live|test)/ vs /sk-livetest/', () => {
    const kit = vendoredFrom(kitFiles())
    const vendored = new Map(kit)
    vendored.set('policies/rule.ts', b('export const KEY = /sk-livetest/;\n'))
    assert.match(fileSetProblems('guard', kit, vendored).join('\n'), /guard\/policies\/rule\.ts/)
  })

  test('a restyle is drift too: vendored files are copied verbatim', () => {
    const kit = vendoredFrom(kitFiles())
    const vendored = new Map(kit)
    vendored.set('policies/rule.ts', b('export const KEY = /sk-(live|test)/\n'))
    assert.equal(fileSetProblems('guard', kit, vendored).length, 1)
  })

  test('a policy file missing from the copy is drift (write-guard.ts was)', () => {
    const kit = vendoredFrom(kitFiles())
    kit.set('policies/write-guard.ts', b('export {}\n'))
    const vendored = vendoredFrom(kitFiles())
    assert.match(fileSetProblems('guard', kit, vendored).join('\n'), /missing.*write-guard\.ts/)
  })

  test('an extra file in the copy is drift', () => {
    const kit = vendoredFrom(kitFiles())
    const vendored = new Map(kit)
    vendored.set('policies/bypass.ts', b('export {}\n'))
    assert.match(fileSetProblems('guard', kit, vendored).join('\n'), /extra.*bypass\.ts/)
  })
})

describe('versionProblems: one version across plugin.json, capabilities.json and the marketplace', () => {
  test('agreeing versions pass', () => {
    assert.deepEqual(versionProblems('guard', vendoredFrom(kitFiles()), '0.10.0'), [])
  })

  test('capabilities.json behind plugin.json fails (the stale copy said 0.8.0 vs 0.9.1)', () => {
    const vendored = vendoredFrom(kitFiles())
    vendored.set('.claude-plugin/capabilities.json', manifest('0.8.0'))
    assert.match(versionProblems('guard', vendored, '0.10.0').join('\n'), /capabilities.*0\.8\.0/)
  })

  test('a marketplace entry that disagrees with plugin.json fails', () => {
    assert.match(
      versionProblems('guard', vendoredFrom(kitFiles()), '0.9.1').join('\n'),
      /marketplace.*0\.9\.1/,
    )
  })

  test('a plugin missing from the marketplace fails', () => {
    assert.notDeepEqual(versionProblems('guard', vendoredFrom(kitFiles()), undefined), [])
  })
})

describe('verify: the whole gate, fail closed', () => {
  test('a faithful copy at the released pin passes', async () => {
    assert.deepEqual(await verify(setup()), [])
  })

  test('a release tag that does not resolve to the pinned commit fails', async () => {
    const source = fakeSource({ tags: { 'v2.2.0': OTHER } })
    assert.match((await verify(setup({ source }))).join('\n'), /v2\.2\.0.*resolves to/)
  })

  test('an unknown release tag fails', async () => {
    const problems = await verify(setup({ provenance: { release: 'v9.9.9' } }))
    assert.match(problems.join('\n'), /v9\.9\.9/)
  })

  test('an API failure fails closed instead of passing', async () => {
    const problems = await verify(setup({ source: fakeSource({ fail: true }) }))
    assert.match(problems.join('\n'), /503/)
  })

  test('deliberate drift: a hand edit to a vendored policy fails twice over', async () => {
    const vendored = vendoredFrom(kitFiles())
    const ctx = setup({ vendored })
    vendored.set('policies/rule.ts', b('export const KEY = /sk-live/;\n'))
    const problems = (await verify(ctx)).join('\n')
    assert.match(problems, /hand-modified.*policies\/rule\.ts/)
    assert.match(problems, /content drift.*policies\/rule\.ts/)
  })

  test('deliberate drift with a refreshed snapshot still fails against the Kit source', async () => {
    const vendored = vendoredFrom(kitFiles())
    vendored.set('policies/rule.ts', b('export const KEY = /sk-live/;\n'))
    const problems = await verify(setup({ vendored }))
    assert.match(problems.join('\n'), /content drift.*policies\/rule\.ts/)
  })

  test('a stale copy at an old version fails against a newer released pin', async () => {
    const stale = vendoredFrom(kitFiles('0.9.1', 'export const KEY = /sk-live/;\n'))
    const problems = (await verify(setup({ vendored: stale, marketplaceVersion: '0.9.1' }))).join(
      '\n',
    )
    assert.match(problems, /content drift.*plugin\.json/)
    assert.match(problems, /content drift.*policies\/rule\.ts/)
  })
})

describe('dirSource: a local Kit checkout at the pinned commit', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'kit-source-'))
  after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'fixture@example.invalid')
  git('config', 'user.name', 'fixture')
  git('config', 'commit.gpgsign', 'false')
  mkdirSync(path.join(root, 'plugins', 'guard', 'policies'), { recursive: true })
  writeFileSync(path.join(root, 'plugins', 'guard', 'policies', 'rule.ts'), 'export {}\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'release')
  git('tag', 'v1.0.0')
  const commit = git('rev-parse', 'HEAD')

  test('resolves the tag and reads committed bytes, not working-tree edits', async () => {
    writeFileSync(path.join(root, 'plugins', 'guard', 'policies', 'rule.ts'), 'tampered\n')
    const source = dirSource(root)
    assert.equal(await source.resolveRelease('v1.0.0'), commit)
    assert.equal(await source.head(), commit)
    const files = await source.filesFor(commit, 'guard')
    assert.equal(files.get('policies/rule.ts')?.toString('utf8'), 'export {}\n')
  })

  test('an unknown tag throws, so verify fails closed', async () => {
    await assert.rejects(dirSource(root).resolveRelease('v9.9.9'), /v9\.9\.9/)
  })
})
