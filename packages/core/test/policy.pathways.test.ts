// packages/core/test/policy.pathways.test.ts
//
// NEMESIS T1.2 — one authority for all 8 policy routes (§12.3).
// Every route yields an allow/ask(warn)/deny(block) decision from the
// central engine, never a silent pass. Process routes are argv-based.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decidePathway, POLICY_ROUTES, type PolicyRoute } from '../src/pathways.js'

const VALID = new Set(['allow', 'warn', 'block'])

test('policy pathways: covers all 8 routes', () => {
  assert.equal(POLICY_ROUTES.length, 8)
})

for (const route of POLICY_ROUTES) {
  test(`policy pathways: ${route} yields a decision with a policy id`, () => {
    const d = decidePathway({ route })
    assert.ok(VALID.has(d.decision), `unexpected decision: ${d.decision}`)
    assert.ok(typeof d.policyId === 'string' && d.policyId.length > 0)
    assert.ok(typeof d.message === 'string')
  })
}

test('policy pathways: process-run blocks a destructive argv', () => {
  const d = decidePathway({ route: 'process-run', argv: ['git', 'push', '--force', 'origin', 'main'] })
  assert.equal(d.decision, 'block')
})

test('policy pathways: process-run allows a benign argv', () => {
  const d = decidePathway({ route: 'process-run', argv: ['node', '--version'] })
  assert.equal(d.decision, 'allow')
})

test('policy pathways: process-run with empty argv is not an allow', () => {
  const d = decidePathway({ route: 'process-run', argv: [] })
  assert.notEqual(d.decision, 'allow')
})

test('policy pathways: interactive-process with destructive argv blocks', () => {
  const d = decidePathway({ route: 'interactive-process', argv: ['rm', '-rf', '/'] })
  assert.equal(d.decision, 'block')
})

test('policy pathways: PolicyRoute is the 8-route union', () => {
  const r: PolicyRoute = 'http-request'
  assert.equal(r, 'http-request')
})
