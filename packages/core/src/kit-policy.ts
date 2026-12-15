// RP-03: the kit owns policy/risk decisions. This module is the mods'
// bridge to that authority: it maps the mods' facts onto the kit's
// AutonomyOperation/AutonomyContext shapes and delegates the verdict.
// It contains no verdict logic of its own (ENF-05).

// The lightweight Kit entry: only the policy engine and its dependency-free vocabulary are
// inlined into the installed hooks (no zod, no node: built-ins). It is the same function the
// core root exports. The contract types come from the contracts vocabulary subpath.
import { decideOperation } from '@agentic-sdlc-kit/core/autonomy';
import type {
  AutonomyContext,
  AutonomyDecision,
  AutonomyOperation,
} from '@agentic-sdlc-kit/contracts/autonomy';

export type { AutonomyContext, AutonomyDecision, AutonomyOperation };

export type ModsMode = 'observe' | 'warn' | 'enforce';

export function toStrictness(mode: ModsMode): 'advisory' | 'enforced' {
  return mode === 'enforce' ? 'enforced' : 'advisory';
}

/**
 * The kit's policy decision for an operation. The mods map the kit's
 * verdict (ALLOW/ASK/DENY) to their host response; the kit is the
 * sole authority for the verdict.
 */
export function decidePolicy(
  op: AutonomyOperation,
  ctx: AutonomyContext,
): AutonomyDecision {
  return decideOperation(op, ctx);
}

/**
 * Maps the mods' evidence-gate decision onto the kit's policy engine.
 * The mods' `mode` maps to strictness: observe -> advisory (allow),
 * warn -> advisory (downgrade to ASK = warn), enforce -> enforced
 * (DENY stays DENY = block). The kit's POL-06 fires on stale/missing
 * evidence.
 */
export function decideGate(
  action: 'commit' | 'push' | 'pr-create',
  mode: ModsMode,
  allChecksPass: boolean,
  blockingDetail: string,
): { decision: 'allow' | 'warn' | 'block'; message: string; ruleIds: readonly string[] } {
  if (mode === 'observe') {
    return { decision: 'allow', message: '', ruleIds: [] };
  }
  const op: AutonomyOperation = {
    kind: 'push',
    evidenceFresh: allChecksPass,
  };
  const ctx: AutonomyContext = {
    strictness: mode === 'enforce' ? 'enforced' : 'advisory',
    ceiling: 'R4',
  };
  const result = decideOperation(op, ctx);
  const label = action === 'pr-create' ? 'pull request' : action;
  if (result.verdict === 'ALLOW') {
    return { decision: 'allow', message: `${label}: evidence current`, ruleIds: result.ruleIds };
  }
  if (result.verdict === 'ASK') {
    return {
      decision: 'warn',
      message: `${label} needs current evidence: ${blockingDetail}`,
      ruleIds: result.ruleIds,
    };
  }
  return {
    decision: 'block',
    message: `${label} needs current evidence: ${blockingDetail}`,
    ruleIds: result.ruleIds,
  };
}



