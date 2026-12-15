// packages/core/src/dashboard.ts
//
// SPEC T5.3 — Dashboards: blockers/stale/gates outrank activity.
//
// A dashboard is a prioritized list of items. Blockers, stale evidence and
// gate failures always render before activity, regardless of insertion order.
// The renderer never reorders inside a tier, so equal-priority items keep
// their input order.

export type DashboardPriority = 'blocker' | 'stale' | 'gate' | 'activity'

export interface DashboardItem {
  readonly id: string
  readonly priority: DashboardPriority
  readonly text: string
}

const PRIORITY_RANK: Record<DashboardPriority, number> = {
  blocker: 0,
  stale: 1,
  gate: 2,
  activity: 3,
}

export function prioritizeDashboard(items: readonly DashboardItem[]): DashboardItem[] {
  return [...items].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority])
}
