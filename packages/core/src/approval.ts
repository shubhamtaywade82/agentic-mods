// packages/core/src/approval.ts
//
// SPEC T5.4 — Approval UI as governance events (§8.1).
//
// An approval is an append-only governance record: a press on the UI
// produces a record that can never be edited or deleted, only appended.
// The store refuses a duplicate approval id and never mutates prior records.

export type ApprovalRecord = {
  readonly id: string
  readonly actor: string
  readonly decision: 'approve' | 'reject'
  readonly reason: string
  readonly at: number
}

export type AppendResult =
  | { readonly ok: true; readonly record: ApprovalRecord }
  | { readonly ok: false; readonly reason: 'duplicate-id' | 'invalid' }

export function appendApproval(
  records: readonly ApprovalRecord[],
  record: ApprovalRecord,
): AppendResult {
  if (record.id === '' || record.actor === '' || record.reason === '') {
    return { ok: false, reason: 'invalid' }
  }
  if (records.some((r) => r.id === record.id)) {
    return { ok: false, reason: 'duplicate-id' }
  }
  return { ok: true, record }
}
