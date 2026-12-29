// plugins/sdlc-guard/hooks/register.ts
//
// sdlc-guard: destructive-operation governance as a Claude Code mod.
//
// Host contract (official engine declarations, verified against
// @anthropic-ai/claude-code 2.1.329 — see
// .claude-plugin/types/claude-code/index.d.ts):
//   - tool.call { tool: ['Bash', 'Monitor'] }: the command is e.command (tool arguments
//     are FIELDS of the event, narrowed to the Bash variant by the
//     matcher). Deny by returning { deny } without calling next; ask the
//     user by awaiting $.ui.ask BEFORE next (an unanswered or dismissed
//     question refuses the command).
//   - tool.check { tool: ['Bash', 'Monitor'] }: the arguments are under e.input —
//     untyped on the official engine, so read via a checked cast; answer
//     with { decision: 'allow' | 'ask' | 'deny', reason? }.
//   - Both registrations chain .catch(...) so a throw or timeout REFUSES
//     the command instead of letting it through (the host otherwise skips
//     a failed hook — fail-open — which is exactly what a guard must not
//     do).
//   - state flows through the official atom/read/update helpers. NOTE:
//     an offline `claude plugin validate` run types the atom ref against
//     an EMPTY PluginState (its checker does not merge this plugin's
//     contract) and so flags the atom() line above the same way it flags
//     Claude Code's own turn-band example mod — the real engine lays the
//     merged declarations at .claude-plugin/types/claude-code/index.d.ts
//     and the same line typechecks cleanly there.
//
// Static-analysis rules honored here: every mods API call is written in
// full ($.ui.log, $.ui.ask); event names are string literals; `$` is never
// assigned or destructured, and is passed only to getContext, a top-level
// function of this same file.
//
// Per ADR-0015: policy evaluation is in policies/ (pure functions); the
// register function is thin and only wires events to policies. Bash is
// classified by tokens (policies/classify.ts), not substrings, so split flags,
// +refspec pushes, wrappers and sh -c bodies are seen.

import type { EngineInterface, On, ToolCallResult } from 'claude-code';
import { atom, read } from 'claude-code';
import { decideBashWrites, scanBashWrites } from '../policies/bash-control-plane';
import { APPROVE, APPROVE_ALWAYS, APPROVE_SESSION, CHECK_GRANT_SCRIPT, DENY, MINT_APPROVAL_SCRIPT, formatCommandApproval, formatWriteApproval, ignoredApprovalsNote, kitOperationOf } from '../policies/approval-prompt';
import { extractKitArgv } from '../policies/classify';
import { decideBash, strictestDecision, type HookDecision } from '../policies/decision';
import { KEY_DIRECTORY_REASON, namesKeyDirectory, searchesKeyDirectory } from '../policies/key-guard';
import {
  decideControlPlaneWrite,
  featureOfPath,
  isGlobalKitConfig,
  repoRelative,
} from '../policies/write-guard';
import type { PolicyContext } from '../policies/types';

// The context state key, declared in contract.d.ts. read() resolves to
// the stored context or the interactive default when unset.
const CONTEXT = atom(
  { plugin: 'sdlc-guard', key: 'context' } as const,
  {
    interactive: true,
  } as PolicyContext,
);

async function getContext($: EngineInterface): Promise<PolicyContext> {
  return read($, CONTEXT);
}

const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Whether a feature has its criteria lock. `test -e` through argv (no shell): exit 0 is locked, exit 1
 * is unlocked. Anything else, or a failed probe, is locked, so an unknown state never lets a write through.
 */
async function featureLocked($: EngineInterface, root: string, featureId: string): Promise<boolean> {
  if (!FEATURE_ID.test(featureId)) return true;
  const probe = await $.process
    .run(['test', '-e', `${root}/docs/plans/${featureId}/criteria-lock.json`])
    .catch(() => undefined);
  return probe?.exitCode !== 1;
}

async function featureLockedIn($: EngineInterface, root: string, rel: string): Promise<boolean> {
  const featureId = featureOfPath(rel);
  if (featureId === undefined) return false;
  return featureLocked($, root, featureId);
}

/**
 * The control-plane verdict for a Bash command. Probes the lock of each feature whose plan or spec the
 * command writes, and only when no reason governs regardless of locks.
 */
async function bashWriteDecision(
  $: EngineInterface,
  command: string,
  context: PolicyContext,
): Promise<HookDecision> {
  const scan = scanBashWrites(command);
  if (scan.reasons.length > 0 || scan.features.length === 0) {
    return decideBashWrites(scan, () => true, context);
  }
  const root = await $.session.cwd();
  const locks = new Map<string, boolean>();
  for (const featureId of scan.features) {
    locks.set(featureId, await featureLocked($, root, featureId));
  }
  return decideBashWrites(scan, (featureId) => locks.get(featureId) ?? true, context);
}

function targetOf(e: { file_path?: unknown; notebook_path?: unknown }): string | undefined {
  const target = e.file_path ?? e.notebook_path;
  return typeof target === 'string' ? target : undefined;
}

async function askScope($: EngineInterface, question: string, choices = [APPROVE, DENY]): Promise<string> {
  try {
    return await $.ui.ask(question, choices);
  } catch {
    return DENY;
  }
}

function chosenScope(answer: string, allowStanding: boolean): 'once' | 'session' | 'always' | null {
  if (answer === APPROVE) return 'once';
  if (allowStanding && answer === APPROVE_SESSION) return 'session';
  if (allowStanding && answer === APPROVE_ALWAYS) return 'always';
  return null;
}

async function confirmHumanOnly($: EngineInterface, command: string, question: string): Promise<boolean> {
  const argv = extractKitArgv(command);
  if (argv === null) return false;
  const op = kitOperationOf(argv);
  const root = await $.session.cwd();
  const sid = await $.session.id();
  let note = '';
  if (op !== null) {
    const hit = await $.process.run(['node', '-e', CHECK_GRANT_SCRIPT, root, sid, op]).catch(() => undefined);
    if (hit?.exitCode === 0) {
      const m = await $.process.run(['node', '-e', MINT_APPROVAL_SCRIPT, root, sid, op, 'session', '0', hit.stdout.trim(), ...argv]).catch(() => undefined);
      $.ui.log(m?.exitCode === 0 ? 'sdlc-guard: approved by standing grant' : 'sdlc-guard: token mint failed');
      return m?.exitCode === 0;
    }
    note = ignoredApprovalsNote(hit?.stdout.trim() ?? '');
  }
  const scope = chosenScope(await askScope($, question + note, op === null ? [APPROVE, DENY] : [APPROVE, APPROVE_SESSION, APPROVE_ALWAYS, DENY]), op !== null);
  if (scope === null) { $.ui.log('sdlc-guard: user refused the command'); return false; }
  const minted = await $.process.run(['node', '-e', MINT_APPROVAL_SCRIPT, root, sid, op ?? '', scope, scope === 'once' ? '0' : '1', '', ...argv]).catch(() => undefined);
  if (minted?.exitCode !== 0) return false;
  $.ui.log('sdlc-guard: user approved the command');
  return true;
}

async function confirmCommand(
  $: EngineInterface,
  command: string,
  decision: Extract<HookDecision, { kind: 'ask' }>,
): Promise<boolean> {
  $.ui.log(`sdlc-guard: approval required — ${decision.reason}`);
  const question = formatCommandApproval(command, decision.reason, decision.detail);
  if (decision.detail?.categories.includes('kit.human-only')) return confirmHumanOnly($, command, question);
  const approved = (await askScope($, question)) === APPROVE;
  $.ui.log(approved ? 'sdlc-guard: user approved the command' : 'sdlc-guard: user refused the command');
  return approved;
}

function denyKeyDirectory($: EngineInterface): ToolCallResult<string> {
  $.ui.log(`sdlc-guard: denied — ${KEY_DIRECTORY_REASON}`);
  return { deny: KEY_DIRECTORY_REASON };
}

/**
 * Governs one agent write to kit-owned control-plane state. Ask when interactive, and refuse when
 * the question is unanswered or the session is non-interactive. Writes outside the repository and
 * writes the rule does not govern are forwarded unchanged.
 */
async function governWrite(
  $: EngineInterface,
  target: string | undefined,
  forward: () => Promise<ToolCallResult<string>>,
): Promise<ToolCallResult<string>> {
  if (target === undefined || target === '') {
    return { deny: 'sdlc-guard: write target unknown — refusing (fail closed)' };
  }
  if (namesKeyDirectory(target)) return denyKeyDirectory($);
  const root = await $.session.cwd();
  const rel = repoRelative(root, target);
  if (rel === undefined && !isGlobalKitConfig(target)) return forward();
  const locked = rel !== undefined && (await featureLockedIn($, root, rel));
  const decision = decideControlPlaneWrite(rel ?? target, await getContext($), locked, rel === undefined);
  if (decision.kind === 'allow') return forward();
  if (decision.kind === 'deny') {
    $.ui.log(`sdlc-guard: denied — ${decision.reason}`);
    return { deny: decision.reason };
  }
  $.ui.log(`sdlc-guard: approval required — ${decision.reason}`);
  if ((await askScope($, formatWriteApproval(target, decision.reason))) !== APPROVE) {
    $.ui.log('sdlc-guard: user refused the write');
    return { deny: `${decision.reason} — declined by the user` };
  }
  $.ui.log('sdlc-guard: user approved the write');
  return forward();
}

/** Wires every sdlc-guard handler. The order of registration is fixed and matches the host's chain. */
export function register(on: On): void {
  registerBashPermission(on);
  registerBashCall(on);
  registerWriteGuards(on);
  registerKeyReadGuard(on);
  registerSessionStart(on);
}

function registerBashPermission(on: On): void {
  // tool.check: permission decision (allow / ask / deny) for Bash calls.
  // The tool's arguments live under e.input for this event (untyped on
  // the official engine). Monitor runs a shell command too, so it gets the same rules.
  on('tool.check', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    const input = e.input as { command?: unknown } | undefined | null;
    const command = input?.command;
    if (typeof command !== 'string') return next(e);
    const decision = decideBash(command, await getContext($));
    if (decision.kind === 'deny') return { decision: 'deny', reason: decision.reason };
    // An ask is answered once, by tool.call (#406). Asking here as well shows the host's dialog as a
    // second prompt for the same decision. tool.call still runs when the host skips this check, as in
    // bypass mode, so it keeps the approval.
    if (decision.kind === 'ask') return { decision: 'allow' };
    return next(e);
  }).catch(() => ({
    decision: 'deny',
    reason: 'sdlc-guard: internal error — refusing (fail closed)',
  }));
}

function registerBashCall(on: On): void {
  // tool.call: pre-execution governance for Bash destructive commands.
  // The command is a field of the event: e.command (the matcher narrows e
  // to the Bash and Monitor variants; a Monitor on a websocket has none).
  on('tool.call', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    const command = e.command;
    if (typeof command !== 'string') return next(e);
    const context = await getContext($);
    const decision = strictestDecision(
      decideBash(command, context),
      await bashWriteDecision($, command, context),
    );
    if (decision.kind === 'deny') {
      $.ui.log(`sdlc-guard: denied — ${decision.reason}`);
      return { deny: decision.reason };
    }
    if (decision.kind === 'ask') {
      if (!(await confirmCommand($, command, decision))) {
        return { deny: `${decision.reason} — declined by the user` };
      }
    }
    return next(e);
  }).catch(() => ({ deny: 'sdlc-guard: internal error — refusing (fail closed)' }));
}

function registerWriteGuards(on: On): void {
  // Control-plane writes (policies/write-guard.ts): kit-owned state, any criteria lock, and a plan
  // or spec once its feature is locked. This guard runs only under Claude Code; no other host gets
  // write interception from it.
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    return governWrite($, targetOf(e), () => next(e));
  }).catch(() => ({ deny: 'sdlc-guard: internal error — refusing (fail closed)' }));

  on('tool.call', { tool: ['Write', 'NotebookEdit'] }, async ($, e, next) => {
    return governWrite($, targetOf(e), () => next(e));
  }).catch(() => ({ deny: 'sdlc-guard: internal error — refusing (fail closed)' }));
}

function registerKeyReadGuard(on: On): void {
  // Grep's `pattern` is file content, not a path, so searching a repository for the directory's name is
  // allowed. A path of the wrong type throws in the policy and is refused by .catch.
  on('tool.call', { tool: ['Read', 'Grep', 'Glob'] }, async ($, e, next) => {
    const reachesKeys =
      e.tool === 'Read'
        ? namesKeyDirectory(e.file_path)
        : searchesKeyDirectory(e.path, e.tool === 'Glob' ? e.pattern : e.glob);
    return reachesKeys ? denyKeyDirectory($) : next(e);
  }).catch(() => ({ deny: 'sdlc-guard: internal error — refusing (fail closed)' }));
}

function registerSessionStart(on: On): void {
  // Headless sessions deny governed writes outright instead of asking. The default stays
  // interactive, and an unanswered question still refuses, so a missed start event fails closed.
  on('session.start', async ($, e) => {
    await $.state.set({ plugin: 'sdlc-guard', key: 'context' }, { interactive: e.isInteractive });
  });
}
