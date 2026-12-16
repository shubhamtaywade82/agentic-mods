// packages/core/test/ui.approval.test.ts
//
// SPEC T5.4 — Approval UI as governance events (§8.1).
// A `ui.press` produces an append-only approval record.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendApproval, type ApprovalRecord } from '../src/approval.js'

const RECORD: ApprovalRecord = {
  id: 'apr-1',
  actor: 'alice',
  decision: 'approve',
  reason: 'looks good',
  at: 1000,
}

test('ui.approval: appends a new record', () => {
  const result = appendApproval([], RECORD)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.deepEqual(result.record, RECORD)
})

test('ui.approval: a duplicate id is refused and adds nothing', () => {
  const first = appendApproval([], RECORD)
  assert.equal(first.ok, true)
  if (!first.ok) return
  const second = appendApproval([first.record], { ...RECORD, reason: 'again' })
  assert.equal(second.ok, false)
  if (second.ok) return
  assert.equal(second.reason, 'duplicate-id')
})

test('ui.approval: an invalid record (empty id) is refused', () => {
  const r = appendApproval([], { ...RECORD, id: '' })
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.equal(r.reason, 'invalid')
})

test('ui.approval: an invalid record (empty actor) is refused', () => {
  const r = appendApproval([], { ...RECORD, id: 'apr-2', actor: '' })
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.equal(r.reason, 'invalid')
})

test('ui.approval: prior records are never mutated', () => {
  const first = appendApproval([], RECORD)
  assert.equal(first.ok, true)
  if (!first.ok) return
  const before = JSON.stringify(first.record)
  appendApproval([first.record], { ...RECORD, id: 'apr-2' })
  assert.equal(JSON.stringify(first.record), before)
})