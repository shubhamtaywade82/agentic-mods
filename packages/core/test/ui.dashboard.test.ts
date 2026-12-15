// packages/core/test/ui.dashboard.test.ts
//
// SPEC T5.3 — Dashboards: blockers/stale/gates outrank activity.
// Render-priority assertion holds regardless of input order.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prioritizeDashboard, type DashboardItem } from '../src/dashboard.js'

test('ui.dashboard: blockers, stale, gates outrank activity', () => {
  const items: DashboardItem[] = [
    { id: 'activity-1', priority: 'activity', text: 'a' },
    { id: 'gate-1', priority: 'gate', text: 'g' },
    { id: 'stale-1', priority: 'stale', text: 's' },
    { id: 'blocker-1', priority: 'blocker', text: 'b' },
  ]
  const ordered = prioritizeDashboard(items).map((i) => i.id)
  assert.deepEqual(ordered, ['blocker-1', 'stale-1', 'gate-1', 'activity-1'])
})

test('ui.dashboard: equal-priority items keep input order', () => {
  const items: DashboardItem[] = [
    { id: 'a1', priority: 'activity', text: 'a' },
    { id: 'a2', priority: 'activity', text: 'b' },
  ]
  assert.deepEqual(prioritizeDashboard(items).map((i) => i.id), ['a1', 'a2'])
})

test('ui.dashboard: empty input yields empty output', () => {
  assert.deepEqual(prioritizeDashboard([]), [])
})

test('ui.dashboard: does not mutate the input array', () => {
  const items: DashboardItem[] = [{ id: 'x', priority: 'activity', text: 'x' }]
  const snapshot = [...items]
  prioritizeDashboard(items)
  assert.deepEqual(items, snapshot)
})