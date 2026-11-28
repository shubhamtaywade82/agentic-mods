// Parsing the strength verdict from `kit verify --strength --json`. Fail closed everywhere.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseStrengthVerdict } from '../src/strength-verdict'

const run = (strength: unknown) => JSON.stringify({ status: 'passed', checks: [], strength })

test('a passed run at or above its threshold is PASS, with the proxy caveat in the reason', () => {
  const v = parseStrengthVerdict(run({ status: 'passed', score: 72, threshold: 60, tool: 'stryker' }))
  assert.equal(v.verdict, 'PASS')
  assert.equal(v.score, 72)
  assert.match(v.reason, /proxy/)
})

test('a failed run is FAIL with its score', () => {
  const v = parseStrengthVerdict(run({ status: 'failed', score: 41, threshold: 60, tool: 'stryker' }))
  assert.equal(v.verdict, 'FAIL')
  assert.equal(v.score, 41)
})

test('an incomplete run is UNKNOWN, with no score invented', () => {
  const v = parseStrengthVerdict(run({ status: 'incomplete', threshold: 60, tool: 'stryker' }))
  assert.equal(v.verdict, 'UNKNOWN')
  assert.equal(v.score, null)
})

test('a passed status that the numbers do not support is UNKNOWN, never PASS', () => {
  assert.equal(parseStrengthVerdict(run({ status: 'passed', score: 10, threshold: 60 })).verdict, 'UNKNOWN')
})

test('no strength section is UNKNOWN: the strength stage did not run', () => {
  assert.equal(parseStrengthVerdict(JSON.stringify({ status: 'passed', checks: [] })).verdict, 'UNKNOWN')
})

test('non-JSON output is UNKNOWN, never a guessed result', () => {
  assert.equal(parseStrengthVerdict('kit: command not found').verdict, 'UNKNOWN')
})

test('an unrecognized status is UNKNOWN', () => {
  assert.equal(parseStrengthVerdict(run({ status: 'maybe', score: 90, threshold: 60 })).verdict, 'UNKNOWN')
})
