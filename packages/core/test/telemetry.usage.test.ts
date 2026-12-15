// packages/core/test/telemetry.usage.test.ts
//
// SPEC T4.5m — turn.step telemetry capture (mods side).
// Real per-request usage is recorded exactly as reported; a step with
// no reported usage stays unreported — estimates never become facts.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  captureTurnStepUsage,
  summarizeTurnUsage,
  type EngineTurnUsage,
} from '../src/session.js'

const REAL: EngineTurnUsage = {
  input_tokens: 1200,
  output_tokens: 300,
  cache_read_input_tokens: 800,
  cache_creation_input_tokens: 100,
  model: 'claude-sonnet-5',
}

test('telemetry.usage: captures a real per-request usage payload', () => {
  const captured = captureTurnStepUsage(REAL)
  assert.deepEqual(captured, {
    inputTokens: 1200,
    outputTokens: 300,
    cacheReadTokens: 800,
    cacheCreationTokens: 100,
    model: 'claude-sonnet-5',
  })
})

test('telemetry.usage: null usage is unreported, never estimated', () => {
  assert.equal(captureTurnStepUsage(null), null)
  assert.equal(captureTurnStepUsage(undefined), null)
})

test('telemetry.usage: malformed usage is unreported, never repaired into a fact', () => {
  assert.equal(captureTurnStepUsage({ ...REAL, output_tokens: -1 }), null)
  assert.equal(captureTurnStepUsage({ ...REAL, input_tokens: Number.NaN }), null)
  assert.equal(captureTurnStepUsage({ ...REAL, model: '' }), null)
})

test('telemetry.usage: summary totals reported steps and counts unreported ones', () => {
  const totals = summarizeTurnUsage([
    captureTurnStepUsage(REAL),
    captureTurnStepUsage(null),
    captureTurnStepUsage({ ...REAL, model: 'claude-haiku-5', input_tokens: 200 }),
  ])
  assert.equal(totals.reportedSteps, 2)
  assert.equal(totals.unreportedSteps, 1)
  assert.equal(totals.inputTokens, 1400)
  assert.equal(totals.outputTokens, 600)
  assert.equal(totals.cacheReadTokens, 1600)
  assert.equal(totals.cacheCreationTokens, 200)
  assert.deepEqual(totals.byModel, { 'claude-sonnet-5': 1, 'claude-haiku-5': 1 })
})
