// plugins/sdlc-guard/policies/decision.ts
//
// Pure decision for one Bash command: the strictest verdict across every
// destructive action the classifier finds. deny beats ask beats allow.

import { classifyCommand } from './classify';
import type { ApprovalDetail } from './approval-prompt';
import { evaluateAction } from './evaluator';
import { KEY_DIRECTORY_REASON, namesKeyDirectory, namesKeyRotation, namesRedException } from './key-guard';
import type { PolicyContext } from './types';

export type HookDecision =
  | { kind: 'allow' }
  | { kind: 'ask'; reason: string; detail?: ApprovalDetail }
  | { kind: 'deny'; reason: string };

const HUMAN_ONLY_REASON =
  'sdlc-guard: kit.human-only: this is a human-only operation. ' +
  'Approve it in this session or invoke the matching Kit MCP operation ' +
  '(kit_accept_changes, kit_elicit, kit_elicit_exempt, kit_lesson_decide, ' +
  'kit_tune_decide, kit_admin_action, kit_approvals_add, kit_approve_red_exception, or kit_review_waive).';

const RED_EXCEPTION_REASON =
  'sdlc-guard: kit.human-only: only the user can approve a Red exception. Call kit_approve_red_exception, ' +
  'which asks them, or show them this line to type at the prompt: ' +
  "`!kit red-exception <feature> <task> --by '<your name>' --reason '<your reason>'`.";

export function decideBash(command: string, context: PolicyContext = { interactive: true }): HookDecision {
  if (namesKeyDirectory(command)) return { kind: 'deny', reason: KEY_DIRECTORY_REASON };
  // TK-02: raw-text hardening denies verdict-key rotate via Bash in any spelling; use kit_admin_action in-session.
  if (namesKeyRotation(command)) return { kind: 'deny', reason: HUMAN_ONLY_REASON };
  if (namesRedException(command)) return { kind: 'deny', reason: RED_EXCEPTION_REASON };
  const actions = classifyCommand(command);
  for (const action of actions) {
    if (action.category === 'kit.human-only') {
      if (!context.interactive) return { kind: 'deny', reason: HUMAN_ONLY_REASON };
      continue;
    }
    const evaluation = evaluateAction(action, context);
    if (evaluation.verdict === 'deny') return { kind: 'deny', reason: `sdlc-guard: ${evaluation.reason}` };
  }
  let reason: string | null = null;
  const detail: ApprovalDetail = { categories: [], paths: [] };
  for (const action of actions) {
    if (action.category === 'kit.human-only') {
      reason ??= HUMAN_ONLY_REASON;
      if (!detail.categories.includes('kit.human-only')) detail.categories.push('kit.human-only');
      continue;
    }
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
