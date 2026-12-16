/**
 * Verdicts are the only vocabulary a mod may use to describe a check.
 * PASS requires current evidence. Missing evidence is UNKNOWN, never PASS.
 */
import { worstEvidenceVerdict } from '@agentic-sdlc-kit/core/evidence'
import { decideGate } from './kit-policy'

export type Verdict = 'PASS' | 'FAIL' | 'STALE' | 'UNKNOWN'

/** The worst verdict of a set. An empty set is UNKNOWN. Delegated to the Kit (ENF-05). */
export function worstVerdict(verdicts: readonly Verdict[]): Verdict {
  return worstEvidenceVerdict(verdicts as readonly ('PASS' | 'FAIL' | 'STALE' | 'UNKNOWN')[])
}

/**
 * `observe` records only, `warn` shows the reason, `enforce` refuses the action.
 * Every mod that refuses an action takes one of these, so behaviour is configured in one place.
 */
export type Mode = 'observe' | 'warn' | 'enforce'

export type DecisionKind = 'allow' | 'warn' | 'block'
export type GatedAction = 'commit' | 'push' | 'pr-create'

export type Decision = {
  decision: DecisionKind
  policyId: string
  message: string
  remediation?: string
}

export function allowed(policyId: string): Decision {
  return { decision: 'allow', policyId, message: '' }
}

/** Turns a violation into a decision according to the configured mode. */
export function violation(
  mode: Mode,
  policyId: string,
  message: string,
  remediation?: string,
): Decision {
  const decision: DecisionKind = mode === 'enforce' ? 'block' : mode === 'warn' ? 'warn' : 'allow'
  return remediation === undefined
    ? { decision, policyId, message }
    : { decision, policyId, message, remediation }
}

/** The text a refusal shows the model or the person. */
export function describeDecision(decision: Decision): string {
  const head = `[${decision.policyId}] ${decision.message}`
  return decision.remediation === undefined ? head : `${head} ${decision.remediation}`
}

export function isBlocking(decision: Decision): boolean {
  return decision.decision === 'block'
}



export type GatedAction = 'commit' | 'push' | 'pr-create'

export function gateDecision(
  action: GatedAction,
  statuses: readonly { readonly check: string; readonly verdict: Verdict; readonly reason: string }[],
  mode: Mode,
): Decision {
  const blocking = statuses.filter((status) => status.verdict !== 'PASS')
  const detail = blocking.map((status) => `${status.check} ${status.verdict} (${status.reason})`).join('; ')
  const result = decideGate(action, mode, blocking.length === 0, detail)
  if (result.decision === 'allow') {
    const label = action === 'pr-create' ? 'pull request' : action
    return { decision: 'allow', policyId: 'evidence-gate', message: `${label}: evidence current` }
  }
  return {
    decision: result.decision,
    policyId: 'evidence-gate',
    message: result.message,
    remediation: 'Run /evidence run to refresh the required checks, then retry.',
  }
}
