// The state root the pane reads, as `kit state-root --json` reports it. Offline and pure. Each refusal is a case
// where the pane must fall back to the repository-local path, not read a path it guessed.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  kitStateRootArgv,
  parseKitStateRoot,
  runsDirFor,
  type KitStateRoot,
} from '../src/kit-state-root'

const ANSWER = {
  projectRoot: '/work/shop',
  stateRoot: '/work/shop/.ai-kit',
  projectId: 'shop-1a2b3c4d',
  source: 'default',
}

const answerOf = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ ...ANSWER, ...overrides })

test('asks the kit for its state root in JSON', () => {
  assert.deepEqual(kitStateRootArgv(), ['kit', 'state-root', '--json'])
})

test('parses the documented answer', () => {
  const parsed = parseKitStateRoot(0, answerOf())
  assert.deepEqual(parsed, { ok: true, value: ANSWER })
})

test('refuses a kit that exits non-zero, such as one too old to know the command', () => {
  const parsed = parseKitStateRoot(2, answerOf())
  assert.equal(parsed.ok, false)
  if (!parsed.ok) assert.match(parsed.error, /exited 2/)
})

test('refuses output that is not JSON, such as a commit id from a stub or an old kit', () => {
  const parsed = parseKitStateRoot(0, 'abc1234def\n')
  assert.equal(parsed.ok, false)
  if (!parsed.ok) assert.match(parsed.error, /did not print JSON/)
})

test('refuses an answer missing a field the pane needs', () => {
  const parsed = parseKitStateRoot(0, answerOf({ stateRoot: '' }))
  assert.equal(parsed.ok, false)
  if (!parsed.ok) assert.match(parsed.error, /lacks projectRoot, stateRoot or projectId/)
})

test('refuses a relative path rather than reading from the working directory', () => {
  const parsed = parseKitStateRoot(0, answerOf({ stateRoot: '.ai-kit' }))
  assert.equal(parsed.ok, false)
  if (!parsed.ok) assert.match(parsed.error, /relative path/)
})

test('refuses a source the kit does not document', () => {
  const parsed = parseKitStateRoot(0, answerOf({ source: 'somewhere' }))
  assert.equal(parsed.ok, false)
  if (!parsed.ok) assert.match(parsed.error, /unknown source/)
})

test('keeps the runs path relative when the state root is inside the repository', () => {
  assert.equal(runsDirFor(ANSWER as KitStateRoot), '.ai-kit/runs')
})

test('keeps the runs path absolute when the state root is outside the repository', () => {
  const answer: KitStateRoot = {
    projectRoot: '/work/shop',
    stateRoot: '/var/kit/shop-1a2b3c4d',
    projectId: 'shop-1a2b3c4d',
    source: 'global-config',
  }
  assert.equal(runsDirFor(answer), '/var/kit/shop-1a2b3c4d/runs')
})

test('does not mistake a sibling directory with the same prefix for the repository', () => {
  const answer: KitStateRoot = {
    projectRoot: '/work/shop',
    stateRoot: '/work/shop-extra/.ai-kit',
    projectId: 'shop-1a2b3c4d',
    source: 'env',
  }
  assert.equal(runsDirFor(answer), '/work/shop-extra/.ai-kit/runs')
})
