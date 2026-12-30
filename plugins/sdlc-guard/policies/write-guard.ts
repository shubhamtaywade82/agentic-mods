// plugins/sdlc-guard/policies/write-guard.ts
//
// Control-plane write rule (kit trust P0, approved design). Pure: the caller supplies whether the
// feature a path belongs to is locked, so this module does no I/O.
//   - .ai-kit/**          kit-owned state: every agent write is governed, also one that reaches it
//                         from outside the session directory (a `..` climb, an absolute path, `~`).
//   - criteria-lock.json  the acceptance-criteria lock: only the kit writes it, so it is governed
//                         wherever it is, before or after a lock exists.
//   - a feature's plan or spec: free until its criteria lock exists, governed after it.
//   - Claude Code settings (.claude/settings.json, .claude/settings.local.json, the user's own): their
//     `env` block can set KIT_STATE_DIR for the session, so every write is governed, in or outside the repo.
// Governed means: interactive -> ask the user; non-interactive -> deny (fail closed).

import { evaluateAction } from './evaluator';
import type { HookDecision } from './decision';
import type { ClassifiedAction, PolicyContext } from './types';

const CONTROL_DIR = '.ai-kit';
const LOCK_FILE = 'criteria-lock.json';

/** Resolves . and .. segments. Returns undefined when a relative path escapes its base. */
export function normalizeRelative(p: string): string | undefined {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg !== '..') {
      out.push(seg);
    } else if (out.length > 0) {
      out.pop();
    } else {
      return undefined;
    }
  }
  return out.join('/');
}

function absoluteSegments(p: string): string[] {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out;
}

/**
 * The repository-relative form of a target path. An absolute path is compared segment by segment
 * after resolving .., so /root/../root/.ai-kit/x is still inside /root. Undefined means the target
 * lies outside the repository; a caller that still wants it checked by name passes outsideRepo to
 * decideControlPlaneWrite.
 */
export function repoRelative(root: string, target: string): string | undefined {
  if (!target.startsWith('/')) return normalizeRelative(target);
  const base = absoluteSegments(root);
  const resolved = absoluteSegments(target);
  if (resolved.length < base.length) return undefined;
  if (base.some((seg, i) => seg !== resolved[i])) return undefined;
  return resolved.slice(base.length).join('/');
}

/** The feature a plan or spec path belongs to, or undefined for any other path. */
export function featureOfPath(rel: string): string | undefined {
  const s = rel.split('/');
  if (s[0] === 'docs' && s[1] === 'plans' && s[2]) return s[2];
  if (s[0] === 'docs' && s[1] === 'specifications' && s[2] === 'features' && s[3]) return s[3];
  return undefined;
}

const GLOBAL_CONFIG = /(^|\/)agentic-sdlc-kit\/config\.yml$/;

/**
 * The global kit config (`$XDG_CONFIG_HOME/agentic-sdlc-kit/config.yml`) names the state root through
 * `stateDir`, so writing it relocates every journal and pin. It sits outside the repository, so it is
 * recognised by name, and the target may be absolute or relative.
 */
export function isGlobalKitConfig(target: string): boolean {
  return GLOBAL_CONFIG.test(absoluteSegments(target).join('/'));
}

const CLAUDE_SETTINGS = /(^|\/)\.claude\/settings(\.local)?\.json$/;

/**
 * A Claude Code settings file, at any depth or outside the repository (the user's own `~/.claude/`).
 * Its `env` block can set KIT_STATE_DIR for the session, which relocates every journal and pin, so the
 * file is recognised by name and every write to it is governed.
 */
export function isClaudeSettings(target: string): boolean {
  return CLAUDE_SETTINGS.test(absoluteSegments(target).join('/'));
}

/**
 * An outside path cannot be made repository-relative, so any .ai-kit segment counts: a session started
 * in a subdirectory, a `..` climb or a `~` path still reaches the repository's state.
 */
function isKitState(rel: string, outsideRepo: boolean): boolean {
  if (outsideRepo) return absoluteSegments(rel).includes(CONTROL_DIR);
  return rel === CONTROL_DIR || rel.startsWith(`${CONTROL_DIR}/`);
}

function governedReason(rel: string, featureLocked: boolean, outsideRepo: boolean): string | undefined {
  if (outsideRepo && isGlobalKitConfig(rel)) {
    return `write to the global kit config ${rel}, which names the state root`;
  }
  if (isClaudeSettings(rel)) {
    return `write to Claude settings ${rel}, which can set KIT_STATE_DIR for the session`;
  }
  if (isKitState(rel, outsideRepo)) {
    return `write to kit-owned state ${rel}`;
  }
  if (rel.split('/').pop() === LOCK_FILE) {
    return `write to the criteria lock ${rel}`;
  }
  if (featureOfPath(rel) !== undefined && featureLocked) {
    return `write to ${rel} after its criteria lock`;
  }
  return undefined;
}

/**
 * The verdict for a governed control-plane write: ask when interactive, deny when headless. Shared by
 * the Edit/Write rule and the Bash rule (bash-control-plane.ts), so both fail the same way.
 */
export function governDecision(reason: string, paths: string[], context: PolicyContext): HookDecision {
  const action: ClassifiedAction = {
    category: 'control-plane.write',
    impact: 'local',
    scope: { paths },
  };
  const evaluation = evaluateAction(action, context);
  if (evaluation.verdict === 'deny') {
    return { kind: 'deny', reason: `sdlc-guard: ${reason} denied (non-interactive, fail-closed)` };
  }
  return { kind: 'ask', reason: `sdlc-guard: ${reason}` };
}

/**
 * The verdict for one agent write to a repository-relative path. `outsideRepo` defaults to false.
 * Only a target outside the repository can be the global config, which lives outside it; a repo
 * file named `agentic-sdlc-kit/config.yml` is an ordinary file. A caller passing an absolute
 * outside target sets it to true.
 */
export function decideControlPlaneWrite(
  rel: string,
  context: PolicyContext,
  featureLocked: boolean,
  outsideRepo = false,
): HookDecision {
  const reason = governedReason(rel, featureLocked, outsideRepo);
  if (reason === undefined) return { kind: 'allow' };
  return governDecision(reason, [rel], context);
}
