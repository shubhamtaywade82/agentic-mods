// The git gate's view of the latest strength run (mods #8). A run counts only as a PASS on the
// repository state it was measured on, inside the configured age. Everything else is refused.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { loadConfig } from '../src/config'
import { strengthGate, type StrengthVerdict } from '../src/strength-verdict'

const NOW = 1_700_000_000_000
const MAX_AGE = 30 * 60_000

const pass: StrengthVerdict = {
  verdict: 'PASS',
  score: 72,
  threshold: 60,
  tool: 'stryker',
  reason: 'mutation score 72% meets 60%',
}

const fresh = {
  verdict: pass,
  ranAt: NOW - 60_000,
  fingerprint: 'abc',
  currentFingerprint: 'abc',
  nowMs: NOW,
  maxAgeMs: MAX_AGE,
}

test('no recorded strength run is UNKNOWN and says how to get one', () => {
  const g = strengthGate({ ...fresh, verdict: null, ranAt: null, fingerprint: null })
  assert.equal(g.verdict, 'UNKNOWN')
  assert.match(g.reason, /\/evidence-strength/)
})

test('a stored FAIL or UNKNOWN is refused with the run\'s own reason', () => {
  const failed: StrengthVerdict = { ...pass, verdict: 'FAIL', score: 41, reason: 'mutation score 41% is below 60%' }
  assert.deepEqual(strengthGate({ ...fresh, verdict: failed }), { verdict: 'FAIL', reason: failed.reason })
  const unknown: StrengthVerdict = { ...pass, verdict: 'UNKNOWN', score: null, reason: 'incomplete' }
  assert.equal(strengthGate({ ...fresh, verdict: unknown }).verdict, 'UNKNOWN')
})

test('a PASS on the same repository state, inside the age, passes', () => {
  const g = strengthGate(fresh)
  assert.equal(g.verdict, 'PASS')
  assert.equal(g.reason, pass.reason)
})

test('an unreadable repository state is UNKNOWN, never a pass', () => {
  const g = strengthGate({ ...fresh, currentFingerprint: null })
  assert.equal(g.verdict, 'UNKNOWN')
})

test('files that changed after the run make the run STALE', () => {
  const g = strengthGate({ ...fresh, currentFingerprint: 'def' })
  assert.equal(g.verdict, 'STALE')
  assert.match(g.reason, /changed after the strength run/)
})

test('a run recorded without a fingerprint is STALE, not matched to the tree', () => {
  const g = strengthGate({ ...fresh, fingerprint: null })
  assert.equal(g.verdict, 'STALE')
})

test('a run older than the configured age is STALE', () => {
  const g = strengthGate({ ...fresh, ranAt: NOW - MAX_AGE - 1 })
  assert.equal(g.verdict, 'STALE')
  assert.match(g.reason, /older than the configured age/)
})

test('a run with no start time is STALE', () => {
  assert.equal(strengthGate({ ...fresh, ranAt: null }).verdict, 'STALE')
})

test('strength is not required by default', async () => {
  const cfg = await loadConfig(async () => {
    throw new Error('ENOENT')
  })
  assert.equal(cfg.value.evidence.strength.required, false)
})

test('evidence.strength.required is read as a boolean; anything else keeps the default', async () => {
  const on = await loadConfig(async () => JSON.stringify({ evidence: { strength: { required: true } } }))
  assert.equal(on.value.evidence.strength.required, true)
  const junk = await loadConfig(async () => JSON.stringify({ evidence: { strength: { required: 'yes' } } }))
  assert.equal(junk.value.evidence.strength.required, false)
})
