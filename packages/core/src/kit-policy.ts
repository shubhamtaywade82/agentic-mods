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
 * The mode of the git gate. Trusted Kit config sets it, a repository file may only tighten it, and
 * with no Kit setting it is `enforce` (D5). The Kit ships no setting for it yet, so it is always
 * `enforce`, whatever `.agentic-mods/config.json` says. A constant, not a call to the Kit's
 * `resolveCompletionGateMode`: that has no lightweight entry and would inline zod into every hooks
 * bundle. A test holds this to the resolver's answer.
 */
export const GATE_MODE = 'enforce' as const;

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
 * The ceiling the gate sends the Kit. R4 is "blocked unless an explicit privileged procedure
 * authorizes" (NEMESIS spec §12.1) and the gate has no such procedure, so it never sends R4.
 * R3 is the highest band that needs none. The trusted source is the active task contract's
 * `autonomy_ceiling`; until the Kit exposes it, this constant is the gate's cap, and nothing a
 * caller or the repository config passes can raise it.
 */
const GATE_CEILING = 'R3' as const satisfies AutonomyContext['ceiling'];

/** The Kit context for a gated git action: strictness from the mode, the fixed ceiling. */
export function gateContext(mode: 'warn' | 'enforce'): AutonomyContext {
  return { strictness: toStrictness(mode), ceiling: GATE_CEILING };
}

/** Each git action is asked about by its own Kit operation kind, so the Kit's audit names it. */
const KIT_KIND = {
  commit: 'commit',
  push: 'push',
  'pr-create': 'pull-request',
} as const satisfies Record<'commit' | 'push' | 'pr-create', AutonomyOperation['kind']>;

/**
 * Asks the kit's policy engine about one gated git action. The mods'
 * `mode` maps to strictness: observe -> no gate (allow), warn ->
 * advisory, enforce -> enforced. The Kit's verdict is the decision:
 * ALLOW -> allow, ASK -> warn, anything else -> block (fail closed).
 * The Kit's POL-06 fires on failed, stale or missing evidence; the
 * caller reduces its check statuses to `allChecksPass`.
 */
export function decideGate(
  action: 'commit' | 'push' | 'pr-create',
  mode: ModsMode,
  allChecksPass: boolean,
  blockingDetail: string,
): {
  decision: 'allow' | 'warn' | 'block';
  message: string;
  ruleIds: readonly string[];
  auditLine: string;
} {
  if (mode === 'observe') {
    return { decision: 'allow', message: '', ruleIds: [], auditLine: '' };
  }
  const op: AutonomyOperation = {
    kind: KIT_KIND[action],
    evidenceFresh: allChecksPass,
  };
  const result = decideOperation(op, gateContext(mode));
  const label = action === 'pr-create' ? 'pull request' : action;
  const decision =
    result.verdict === 'ALLOW' ? 'allow' : result.verdict === 'ASK' ? 'warn' : 'block';
  const message =
    decision === 'allow'
      ? `${label}: evidence current`
      : `${label} needs current evidence: ${blockingDetail} [kit: ${result.auditLine}]`;
  return { decision, message, ruleIds: result.ruleIds, auditLine: result.auditLine };
}
