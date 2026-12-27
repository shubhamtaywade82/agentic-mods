/**
 * The release setup cannot publish by accident, go backwards, or run an action that can change under us.
 *
 *   node --test packages/tooling/release-setup.test.mjs
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT } from './lib/repo.mjs'

const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const json = (...parts) => JSON.parse(read(...parts))
const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true })

test('neither package can be published to npm', () => {
  assert.equal(json('package.json').private, true, 'package.json')
  assert.equal(json('packages', 'core', 'package.json').private, true, 'packages/core/package.json')
})

test('release-please starts no lower than the newest version in the changelog', () => {
  const released = [...read('CHANGELOG.md').matchAll(/^## \[?(\d+\.\d+\.\d+)/gm)].map(
    (match) => match[1],
  )
  const newest = released.sort(compare).at(-1)
  const manifest = json('.release-please-manifest.json')['.']
  assert.ok(
    compare(manifest, newest) >= 0,
    `manifest ${manifest} is lower than changelog ${newest}`,
  )
  assert.equal(json('package.json').version, manifest, 'package.json and the manifest differ')
})

test('release-please leaves the hand-kept changelog alone and stays below 1.0.0', () => {
  const config = json('release-please-config.json')
  const root = config.packages['.']
  assert.equal(root['skip-changelog'], true)
  assert.equal(root['bump-minor-pre-major'], true)
  assert.match(config['bootstrap-sha'] ?? '', /^[0-9a-f]{40}$/)
})

test('every action is pinned to a commit', () => {
  const directory = join('.github', 'workflows')
  let found = 0
  for (const file of readdirSync(join(ROOT, directory))) {
    for (const [, action] of read(directory, file).matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)) {
      if (action.startsWith('./')) continue
      found++
      assert.match(action, /@[0-9a-f]{40}$/, `${file}: ${action}`)
    }
  }
  assert.ok(found >= 4, `only ${found} actions found`)
})
