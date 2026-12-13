// Parser for `review-status/1`: what `kit review <id> verdict --json` prints for one review run. The kit
// is the only verdict authority. This file reads the kit's verdict, freshness and gate, and refuses any
// payload it cannot establish. Every refusal is an error, which the pane shows as unavailable.
//
// It mirrors ReviewStatusSchema (a strict object with two cross-field refinements) in the kit at 523550f
// (packages/contracts/src/review/review-status.ts). The gate invariant is re-checked here, so a payload
// whose gateOpen contradicts its verdict and freshness is refused, not displayed.

import { KIT_ID_PATTERN, type ParseResult } from './kit-bridge'

export const REVIEW_STATUS_SCHEMA_VERSION = 1 as const

const VERDICTS = ['passed', 'none'] as const
const FRESHNESS = ['fresh', 'stale', 'unknown', 'none'] as const
/** Sorted, as hasExactKeys requires. */
const REVIEW_KEYS = [
  'freshness',
  'gateOpen',
  'reason',
  'runId',
  'schemaVersion',
  'verdict',
] as const

export type ReviewVerdict = (typeof VERDICTS)[number]
export type ReviewFreshness = (typeof FRESHNESS)[number]

export type ReviewStatus = {
  readonly schemaVersion: typeof REVIEW_STATUS_SCHEMA_VERSION
  readonly runId: string
  readonly verdict: ReviewVerdict
  readonly freshness: ReviewFreshness
  readonly gateOpen: boolean
  readonly reason: string | null
}

/**
 * What the pane knows about the review: no run named yet, a named run the kit has not answered for (or
 * could not), or the kit's own answer for that run.
 */
export type ReviewState =
  | { readonly kind: 'unset'; readonly runId: null; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly runId: string; readonly reason: string }
  | { readonly kind: 'ready'; readonly runId: string; readonly status: ReviewStatus }

/** The argv that asks the kit for one review's verdict. A run id that is not one kit token is never sent. */
export function kitReviewVerdictArgv(runId: string): string[] | null {
  return KIT_ID_PATTERN.test(runId) ? ['kit', 'review', runId, 'verdict', '--json'] : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True only when the object carries exactly these keys: no extra and no missing. `keys` must be sorted. */
function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((key, index) => key === keys[index])
}

function refuse(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function checkOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): ParseResult<T> {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return { ok: true, value: value as T }
  }
  return refuse(`review-status ${field} ${String(value)} is not one of ${allowed.join(', ')}`)
}

/** The gate is open exactly when the review passed and is fresh; reason is null exactly when it is open. */
function checkGate(
  verdict: ReviewVerdict,
  freshness: ReviewFreshness,
  gateOpen: boolean,
  reason: string | null,
): ParseResult<null> {
  if (gateOpen !== (verdict === 'passed' && freshness === 'fresh')) {
    return refuse('review-status gateOpen contradicts verdict and freshness')
  }
  if (gateOpen) {
    return reason === null
      ? { ok: true, value: null }
      : refuse('review-status gate is open but carries a reason')
  }
  return typeof reason === 'string' && reason.length > 0
    ? { ok: true, value: null }
    : refuse('review-status gate is closed without a reason')
}

/**
 * Parses the output of `kit review <runId> verdict --json`. The payload must name the run that was asked
 * for: an answer for another run is refused, never shown.
 */
export function parseReviewStatus(text: string, runId: string): ParseResult<ReviewStatus> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return refuse('kit review verdict did not print JSON')
  }
  if (!isRecord(raw) || !hasExactKeys(raw, REVIEW_KEYS)) {
    return refuse('kit review verdict is not the exact review-status/1 shape')
  }
  if (raw['schemaVersion'] !== REVIEW_STATUS_SCHEMA_VERSION) {
    return refuse(
      `kit review verdict has schemaVersion ${String(raw['schemaVersion'])}, not ${REVIEW_STATUS_SCHEMA_VERSION}`,
    )
  }
  if (raw['runId'] !== runId) {
    return refuse(`kit review verdict is for ${String(raw['runId'])}, not ${runId}`)
  }
  const verdict = checkOneOf(raw['verdict'], VERDICTS, 'verdict')
  if (!verdict.ok) return verdict
  const freshness = checkOneOf(raw['freshness'], FRESHNESS, 'freshness')
  if (!freshness.ok) return freshness
  const gateOpen = raw['gateOpen']
  const reason = raw['reason']
  if (typeof gateOpen !== 'boolean') return refuse('review-status gateOpen is not a boolean')
  if (!(reason === null || typeof reason === 'string')) {
    return refuse('review-status reason is neither null nor a string')
  }
  const gate = checkGate(verdict.value, freshness.value, gateOpen, reason)
  if (!gate.ok) return gate
  return {
    ok: true,
    value: {
      schemaVersion: REVIEW_STATUS_SCHEMA_VERSION,
      runId,
      verdict: verdict.value,
      freshness: freshness.value,
      gateOpen,
      reason,
    },
  }
}
