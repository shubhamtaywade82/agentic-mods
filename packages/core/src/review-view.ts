// The pure view of the review in the kit pane. It names the kit's verdict and never derives one. Only the
// kit's own open gate is drawn as a pass: no run named, a run the kit has not answered for, a payload the
// parser refused, and a closed gate are all drawn as not passed.

import type { KitLook } from './kit-view'
import type { ReviewState, ReviewStatus } from './review-status'

export type ReviewView = {
  readonly title: string
  readonly look: KitLook
  readonly lines: readonly string[]
}

const OPEN: KitLook = { tone: 'success', glyph: '✓' }
const CLOSED_BLOCKER: KitLook = { tone: 'error', glyph: '✗' }
const CLOSED_STALE: KitLook = { tone: 'warning', glyph: '↻' }
const CLOSED_UNKNOWN: KitLook = { tone: 'warning', glyph: '!' }
const NOT_NAMED: KitLook = { tone: 'inactive', glyph: '○' }
const UNAVAILABLE: KitLook = { tone: 'warning', glyph: '!' }

function closedLook(status: ReviewStatus): KitLook {
  if (status.verdict === 'none') return CLOSED_BLOCKER
  return status.freshness === 'stale' ? CLOSED_STALE : CLOSED_UNKNOWN
}

function readyView(runId: string, status: ReviewStatus): ReviewView {
  const title = `review  ${runId}  ${status.verdict}, ${status.freshness}`
  if (status.gateOpen) {
    return { title, look: OPEN, lines: ['the kit gate accepts this review'] }
  }
  return { title, look: closedLook(status), lines: [status.reason ?? 'the kit gate is closed'] }
}

export function reviewView(state: ReviewState): ReviewView {
  if (state.kind === 'unset') {
    return { title: 'review  not named', look: NOT_NAMED, lines: [state.reason] }
  }
  if (state.kind === 'unavailable') {
    return {
      title: `review  ${state.runId}  unavailable`,
      look: UNAVAILABLE,
      lines: [state.reason],
    }
  }
  return readyView(state.runId, state.status)
}
