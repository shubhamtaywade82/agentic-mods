// The evidence gate asks the Kit's policy engine about each git action by its own kind, and the
// Kit's verdict (not the mods' mode) decides allow, warn or block. Failed, stale and missing
// checks must block in enforce mode for commit, push and pull request alike (Kit POL-06).

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { decideGate, gateContext } from '../src/kit-policy'
import { evaluateEvidenceChecks as evaluateChecks, gateDecision, type CheckRecord, type GatedAction } from '@agentic-mods/core'

const ACTIONS: ReadonlyArray<[GatedAction, string]> = [
  ['commit', 'commit'],
  ['push', 'push'],
  ['pr-create', 'pull-request'],
]
const NOW = 1_700_000_000_000
const MAX_AGE = 30 * 60_000
const FINGERPRINT = 'sha256:current'

function record(over: Partial<CheckRecord> = {}): CheckRecord {
  return {
    check: 'build',
    argv: ['npm', 'run', 'build'],
    exitCode: 0,
    fingerprint: FINGERPRINT,
    ranAt: NOW - 60_000,
    durationMs: 1000,
    source: 'run',
    ...over,
  }
}

function statusesFor(latest: CheckRecord | null) {
  const map = new Map(latest === null ? [] : [[latest.check, latest] as const])
  return evaluateChecks({ required: ['build'], latest: map, currentFingerprint: FINGERPRINT, nowMs: NOW, maxAgeMs: MAX_AGE })
}

for (const [action, kind] of ACTIONS) {
  test(`${action}: the Kit is asked about kind ${kind}, not a stand-in`, () => {
    const result = decideGate(action, 'enforce', false, 'build FAIL (exit 1)')
    assert.match(result.auditLine, new RegExp(`kind=${kind}( |$)`))
  })

  test(`${action}: failed or stale evidence blocks in enforce mode (POL-06)`, () => {
    const result = decideGate(action, 'enforce', false, 'build FAIL (exit 1)')
    assert.equal(result.decision, 'block')
    assert.deepEqual(result.ruleIds, ['POL-06'])
  })

  test(`${action}: current evidence allows in enforce mode`, () => {
    const result = decideGate(action, 'enforce', true, '')
    assert.equal(result.decision, 'allow')
    assert.deepEqual(result.ruleIds, [])
  })

  test(`${action}: warn mode asks (warns) on failed evidence`, () => {
    const result = decideGate(action, 'warn', false, 'build STALE')
    assert.equal(result.decision, 'warn')
    assert.deepEqual(result.ruleIds, ['POL-06'])
  })

  test(`${action}: observe mode never consults the gate`, () => {
    assert.equal(decideGate(action, 'observe', false, 'x').decision, 'allow')
  })

  test(`${action}: a failed check blocks through gateDecision`, () => {
    const decision = gateDecision(action, statusesFor(record({ exitCode: 1 })), 'enforce')
    assert.equal(decision.decision, 'block')
    assert.match(decision.message, /build FAIL/)
    assert.match(decision.message, new RegExp(`kind=${kind}`))
  })

  test(`${action}: a stale check blocks through gateDecision`, () => {
    const changed = gateDecision(
      action,
      statusesFor(record({ fingerprint: 'sha256:old' })),
      'enforce',
    )
    assert.equal(changed.decision, 'block')
    assert.match(changed.message, /build STALE/)
    const old = gateDecision(action, statusesFor(record({ ranAt: NOW - MAX_AGE - 1 })), 'enforce')
    assert.equal(old.decision, 'block')
  })

  test(`${action}: a missing or unknown check status fails closed`, () => {
    assert.equal(gateDecision(action, statusesFor(null), 'enforce').decision, 'block')
    const unknown = gateDecision(action, statusesFor(record({ exitCode: null })), 'enforce')
    assert.equal(unknown.decision, 'block')
    assert.match(unknown.message, /UNKNOWN/)
  })

  test(`${action}: current passing evidence allows through gateDecision`, () => {
    assert.equal(gateDecision(action, statusesFor(record()), 'enforce').decision, 'allow')
  })
}

// The host must not raise the Kit's autonomy ceiling. R4 is "blocked unless an explicit privileged
// procedure authorizes" (NEMESIS spec §12.1); the gate has no such procedure, so it never sends R4.
// Until the Kit exposes the active task contract's ceiling, the gate sends R3, the highest band that
// needs no privileged procedure, so no git action is authorized above what push already needed.
test('the gate never sends the Kit a ceiling above R3', () => {
  for (const mode of ['warn', 'enforce'] as const) {
    assert.equal(gateContext(mode).ceiling, 'R3')
  }
})

test('the gate context comes from the mode only, never from the caller', () => {
  assert.deepEqual(gateContext('enforce'), { strictness: 'enforced', ceiling: 'R3' })
  assert.deepEqual(gateContext('warn'), { strictness: 'advisory', ceiling: 'R3' })
})
