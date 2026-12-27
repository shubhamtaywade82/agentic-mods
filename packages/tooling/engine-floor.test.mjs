/**
 * One minimum Claude Code version, the same in CI and in every document that states it.
 * The floor must stay at or above 2.1.339: before it a `.catch` handler had 1 second to run, not 15
 * (https://code.claude.com/docs/en/plugins/mods/reference#limits).
 *
 *   node --test packages/tooling/engine-floor.test.mjs
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT } from './lib/repo.mjs'

const FLOOR = '2.1.358'
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')

test('CI runs the floor and the latest release', () => {
  const workflow = read('.github', 'workflows', 'check.yml')
  assert.match(workflow, new RegExp(`claude: \\['${FLOOR}', 'latest'\\]`))
  for (const [, version] of workflow.matchAll(/@anthropic-ai\/claude-code@(\d+\.\d+\.\d+)/g)) {
    assert.equal(version, FLOOR)
  }
})

test('every stated minimum is the floor', () => {
  const documents = [
    ['README.md'],
    ['CONTRIBUTING.md'],
    ...readdirSync(join(ROOT, 'mods')).map((mod) => ['mods', mod, 'README.md']),
  ]
  const stated = /(?:Needs|Requires) Claude Code v?(\d+\.\d+\.\d+)|`(\d+\.\d+\.\d+)`\/`latest`|Claude Code (\d+\.\d+\.\d+) and latest/g
  let found = 0
  for (const parts of documents) {
    for (const match of read(...parts).matchAll(stated)) {
      found++
      assert.equal(match[1] ?? match[2] ?? match[3], FLOOR, parts.join('/'))
    }
  }
  assert.ok(found >= 4, `only ${found} statements found`)
})
