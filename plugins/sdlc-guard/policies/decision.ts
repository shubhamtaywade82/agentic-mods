// plugins/sdlc-guard/policies/decision.ts
//
// Pure decision for one Bash command: the strictest verdict across every
// destructive action the classifier finds. deny beats ask beats allow.

import { classifyCommand } from './classify';
import type { ApprovalDetail } from './approval-prompt';
import { evaluateAction } from './evaluator';
import type { PolicyContext } from './types';

export type HookDecision =
  | { kind: 'allow' }
  | { kind: 'ask'; reason: string; detail?: ApprovalDetail }
  | { kind: 'deny'; reason: string };

export function decideBash(command: string, context: PolicyContext = { interactive: true }): HookDecision {
  for (const action of classifyCommand(command)) {
    if (action.category === 'kit.human-only') {
      return {
        kind: 'deny',
        reason:
          'sdlc-guard: kit.human-only: this is a human-only operation. ' +
          'Run it through the Kit MCP operation in this session ' +
          '(kit_accept_changes, kit_elicit, kit_approve_red_exception, or kit_review_waive) ' +
          'so Claude Code can request your approval here. Direct Bash invocation is refused.',
      };
    }
    const evaluation = evaluateAction(action, context);
    if (evaluation.verdict === 'deny') return { kind: 'deny', reason: `sdlc-guard: ${evaluation.reason}` };
    if (evaluation.verdict === 'require-approval') {
      // keep collecting; deny already handled above
    }
  }
  let reason: string | null = null;
  const detail: ApprovalDetail = { categories: [], paths: [] };
  for (const action of classifyCommand(command)) {
    if (action.category === 'kit.human-only') continue;
    const evaluation = evaluateAction(action, context);
    if (evaluation.verdict !== 'require-approval') continue;
    reason ??= `sdlc-guard: ${evaluation.reason}`;
    if (!detail.categories.includes(action.category)) detail.categories.push(action.category);
    for (const path of action.scope.paths) if (!detail.paths.includes(path)) detail.paths.push(path);
  }
  return reason === null ? { kind: 'allow' } : { kind: 'ask', reason, detail };
}

/** Combines two verdicts for the same command: deny beats ask beats allow. */
export function strictestDecision(a: HookDecision, b: HookDecision): HookDecision {
  if (a.kind === 'deny') return a;
  if (b.kind === 'deny') return b;
  if (a.kind === 'ask') return a;
  return b;
}
