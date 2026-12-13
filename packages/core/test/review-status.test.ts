// The review band: parse review-status/1 strictly, build the verdict argv from one kit id, and draw only the
// kit's open gate as a pass. Each refusal below is a payload the mod must not show as green.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { kitReviewVerdictArgv, parseReviewStatus, type ReviewState } from '../src/review-status'
import { reviewView } from '../src/review-view'

const RUN = 'REV-401'

function payload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schemaVersion: 1,
    runId: RUN,
    verdict: 'passed',
    freshness: 'fresh',
    gateOpen: true,
    reason: null,
    ...overrides,
  })
}

test('parses a passed and fresh review as an open gate', () => {
  const parsed = parseReviewStatus(payload(), RUN)
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.deepEqual(parsed.value, {
    schemaVersion: 1,
    runId: RUN,
    verdict: 'passed',
    freshness: 'fresh',
    gateOpen: true,
    reason: null,
  })
})

test('parses a passed review whose content changed as a closed gate with its reason', () => {
  const reason = 'the reviewed content changed after the review'
  const parsed = parseReviewStatus(payload({ freshness: 'stale', gateOpen: false, reason }), RUN)
  assert.equal(parsed.ok, true)
  if (parsed.ok) assert.equal(parsed.value.reason, reason)
})

test('parses a run with no passed review as none, closed', () => {
  const reason = `no review has been journaled for ${RUN}`
  const parsed = parseReviewStatus(
    payload({ verdict: 'none', freshness: 'none', gateOpen: false, reason }),
    RUN,
  )
  assert.equal(parsed.ok, true)
})

test('refuses output that is not JSON', () => {
  const parsed = parseReviewStatus('review REV-401: verdict=passed', RUN)
  assert.deepEqual(parsed, { ok: false, error: 'kit review verdict did not print JSON' })
})

test('refuses an extra key: the schema is strict, so an unknown field is never ignored', () => {
  const parsed = parseReviewStatus(JSON.stringify({ ...JSON.parse(payload()), extra: true }), RUN)
  assert.equal(parsed.ok, false)
})

test('refuses a missing key', () => {
  const { reason: _omitted, ...withoutReason } = JSON.parse(payload()) as Record<string, unknown>
  void _omitted
  assert.equal(parseReviewStatus(JSON.stringify(withoutReason), RUN).ok, false)
})

test('refuses an unknown schemaVersion', () => {
  const parsed = parseReviewStatus(payload({ schemaVersion: 2 }), RUN)
  assert.equal(parsed.ok, false)
})

test('refuses an answer for another run, so one review cannot be shown as another', () => {
  const parsed = parseReviewStatus(payload({ runId: 'REV-999' }), RUN)
  assert.deepEqual(parsed, { ok: false, error: `kit review verdict is for REV-999, not ${RUN}` })
})

test('refuses an open gate on stale content: gateOpen must equal passed AND fresh', () => {
  const parsed = parseReviewStatus(
    payload({ freshness: 'stale', gateOpen: true, reason: null }),
    RUN,
  )
  assert.equal(parsed.ok, false)
})

test('refuses an open gate on unknown freshness, which the kit cannot claim is fresh', () => {
  const parsed = parseReviewStatus(
    payload({ freshness: 'unknown', gateOpen: true, reason: null }),
    RUN,
  )
  assert.equal(parsed.ok, false)
})

test('refuses an open gate that still carries a reason', () => {
  const parsed = parseReviewStatus(payload({ reason: 'stale' }), RUN)
  assert.equal(parsed.ok, false)
})

test('refuses a closed gate with no reason', () => {
  const parsed = parseReviewStatus(
    payload({ freshness: 'stale', gateOpen: false, reason: null }),
    RUN,
  )
  assert.equal(parsed.ok, false)
})

test('refuses a verdict outside the kit enum, such as a failed review the kit never journals', () => {
  const parsed = parseReviewStatus(
    payload({ verdict: 'failed', gateOpen: false, reason: 'x' }),
    RUN,
  )
  assert.equal(parsed.ok, false)
})

test('refuses a non-boolean gateOpen and a non-string reason', () => {
  assert.equal(parseReviewStatus(payload({ gateOpen: 'true' }), RUN).ok, false)
  assert.equal(
    parseReviewStatus(payload({ freshness: 'stale', gateOpen: false, reason: 7 }), RUN).ok,
    false,
  )
})

test('builds the verdict argv from one kit id and never from a token that is not one', () => {
  assert.deepEqual(kitReviewVerdictArgv(RUN), ['kit', 'review', RUN, 'verdict', '--json'])
  for (const bad of ['', '-x', 'REV 401', 'REV-401; rm -rf /', '$(whoami)', 'a'.repeat(65)]) {
    assert.equal(kitReviewVerdictArgv(bad), null, `refused ${JSON.stringify(bad)}`)
  }
})

test('draws only the kit open gate as a pass', () => {
  const open: ReviewState = {
    kind: 'ready',
    runId: RUN,
    status: {
      schemaVersion: 1,
      runId: RUN,
      verdict: 'passed',
      freshness: 'fresh',
      gateOpen: true,
      reason: null,
    },
  }
  assert.equal(reviewView(open).look.tone, 'success')
  assert.match(reviewView(open).title, /passed, fresh/)
})

test('never draws a closed, unset or unavailable review as a pass', () => {
  const closed: ReviewState[] = [
    { kind: 'unset', runId: null, reason: 'no review run is named' },
    { kind: 'unavailable', runId: RUN, reason: 'kit review verdict failed (exit 1)' },
    {
      kind: 'ready',
      runId: RUN,
      status: {
        schemaVersion: 1,
        runId: RUN,
        verdict: 'passed',
        freshness: 'stale',
        gateOpen: false,
        reason: 'changed',
      },
    },
    {
      kind: 'ready',
      runId: RUN,
      status: {
        schemaVersion: 1,
        runId: RUN,
        verdict: 'none',
        freshness: 'none',
        gateOpen: false,
        reason: 'none',
      },
    },
    {
      kind: 'ready',
      runId: RUN,
      status: {
        schemaVersion: 1,
        runId: RUN,
        verdict: 'passed',
        freshness: 'unknown',
        gateOpen: false,
        reason: 'git',
      },
    },
  ]
  for (const state of closed) {
    assert.notEqual(reviewView(state).look.tone, 'success', JSON.stringify(state))
  }
})

test('shows the stale and unknown freshness as warnings and a missing review as an error', () => {
  const view = (verdict: 'passed' | 'none', freshness: 'stale' | 'unknown' | 'none') =>
    reviewView({
      kind: 'ready',
      runId: RUN,
      status: { schemaVersion: 1, runId: RUN, verdict, freshness, gateOpen: false, reason: 'why' },
    }).look
  assert.equal(view('passed', 'stale').tone, 'warning')
  assert.equal(view('passed', 'unknown').tone, 'warning')
  assert.equal(view('none', 'none').tone, 'error')
})
