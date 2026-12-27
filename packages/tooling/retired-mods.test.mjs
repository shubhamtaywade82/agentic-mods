/**
 * A retired mod must leave nothing behind: Claude Code drops the old entry from a user's settings
 * only when `renames` maps its name to null, and a name left in the native list lets another plugin
 * borrow it to write the mods' shared state.
 *
 *   node --test packages/tooling/retired-mods.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT } from './lib/repo.mjs'
import { RETIRED } from './lib/retired.mjs'

const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const marketplace = JSON.parse(read('.claude-plugin', 'marketplace.json'))

test('the five visibility mods Claude Code already covers are retired', () => {
  assert.deepEqual(
    ['cache-clock', 'next-steps', 'pulse', 'session-wrapped', 'turn-replay'].filter(
      (name) => !RETIRED.includes(name),
    ),
    [],
  )
})

test('the marketplace maps every retired name to null and lists none of them', () => {
  assert.deepEqual(marketplace.renames, Object.fromEntries(RETIRED.map((name) => [name, null])))
  const listed = marketplace.plugins.map((plugin) => plugin.name)
  assert.deepEqual(
    RETIRED.filter((name) => listed.includes(name)),
    [],
  )
})

test('no folder, trust list, installed firewall or preset still names a retired mod', () => {
  const presets = readdirSync(join(ROOT, 'presets')).map((file) => ['presets', file])
  const files = [
    ['packages', 'core', 'src', 'native.ts'],
    ['mods', 'mod-firewall', 'hooks', 'register.js'],
    ['registry', 'native-mods.json'],
    ...presets,
  ]
  for (const name of RETIRED) {
    assert.equal(existsSync(join(ROOT, 'mods', name)), false, `mods/${name}`)
    for (const file of files) {
      assert.doesNotMatch(read(...file), new RegExp(`['"]${name}['"]`), `${file.join('/')}: ${name}`)
    }
  }
})
