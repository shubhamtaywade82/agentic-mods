// The test-strength verdict for evidence-gate (roadmap Phase 4B, mods #8). Reads the `strength`
// section of `kit verify --strength --json` strictly. Fail closed: only a run that completed and
// reached its threshold is PASS. A run that was incomplete, missing, or internally inconsistent
// is UNKNOWN, never a guessed score.
//
// The score is a proxy for test strength: the share of generated mutants the suite killed in one
// run with one tool. It is not proof that the code is correct, and the reason text says so.

import type { Verdict } from './policy'

export type StrengthVerdict = {
  verdict: Verdict
  score: number | null
  threshold: number | null
  tool: string | null
  reason: string
}

const PROXY_NOTE = 'a mutation score is a proxy for test strength, not proof of correctness'

function unknown(reason: string): StrengthVerdict {
  return { verdict: 'UNKNOWN', score: null, threshold: null, tool: null, reason }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseStrengthVerdict(stdout: string): StrengthVerdict {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return unknown('kit verify did not print JSON, so no strength was read')
  }
  if (!isRecord(raw) || !isRecord(raw['strength'])) {
    return unknown('this run has no strength evidence (kit verify --strength was not run, or the kit is older)')
  }
  const s = raw['strength']
  const score = typeof s['score'] === 'number' ? s['score'] : null
  const threshold = typeof s['threshold'] === 'number' ? s['threshold'] : null
  const tool = typeof s['tool'] === 'string' ? s['tool'] : null
  const status = s['status']

  if (status === 'incomplete') {
    return { verdict: 'UNKNOWN', score: null, threshold, tool, reason: `the mutation run was incomplete; no score (${PROXY_NOTE})` }
  }
  if (score === null || threshold === null) {
    return unknown(`the strength evidence has no score or threshold; not read as a result (${PROXY_NOTE})`)
  }
  if (status === 'passed') {
    // Trust the kit's status only when the numbers agree with it.
    if (score >= threshold) {
      return { verdict: 'PASS', score, threshold, tool, reason: `mutation score ${score}% meets ${threshold}% (${PROXY_NOTE})` }
    }
    return unknown(`the kit reported passed, but ${score}% is below ${threshold}%: inconsistent, not read as a pass`)
  }
  if (status === 'failed') {
    return { verdict: 'FAIL', score, threshold, tool, reason: `mutation score ${score}% is below ${threshold}% (${PROXY_NOTE})` }
  }
  return unknown(`unrecognized strength status; not read as a result`)
}

/** What a git gate knows about the latest strength run. */
export type StrengthGateInput = {
  /** The stored verdict, or null when no strength run has been recorded. */
  verdict: StrengthVerdict | null
  /** When the run started, and the repository fingerprint taken before it started. */
  ranAt: number | null
  fingerprint: string | null
  /** The repository now. Null when git cannot answer. */
  currentFingerprint: string | null
  nowMs: number
  maxAgeMs: number
}

/**
 * Whether the latest strength run still counts for a git gate. Only a PASS on the repository state
 * it was measured on, inside the configured age, counts. Everything else is refused, with the
 * reason. The fingerprint is taken before the run starts, so a change during the run is stale.
 */
export function strengthGate(input: StrengthGateInput): { verdict: Verdict; reason: string } {
  if (input.verdict === null) {
    return { verdict: 'UNKNOWN', reason: 'no strength run recorded; run /evidence-strength' }
  }
  if (input.verdict.verdict !== 'PASS') {
    return { verdict: input.verdict.verdict, reason: input.verdict.reason }
  }
  if (input.currentFingerprint === null) {
    return { verdict: 'UNKNOWN', reason: 'repository state unreadable, so the strength run cannot be matched to it' }
  }
  if (input.fingerprint !== input.currentFingerprint) {
    return { verdict: 'STALE', reason: 'files changed after the strength run' }
  }
  if (input.ranAt === null || input.nowMs - input.ranAt > input.maxAgeMs) {
    return { verdict: 'STALE', reason: 'the strength run is older than the configured age' }
  }
  return { verdict: 'PASS', reason: input.verdict.reason }
}
