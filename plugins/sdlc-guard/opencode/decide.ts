// plugins/sdlc-guard/opencode/decide.ts
//
// The guard's verdict for one OpenCode tool call. It judges with the SAME pure policies the Claude Code
// hooks use (../policies) and holds no policy of its own beyond the OpenCode configuration rule below,
// which exists because OpenCode loads the guard from that configuration. guard.ts loads it into OpenCode.
//
// Tool shapes (verified against opencode-ai 1.19.6 and 2.6.4): 1.x names the file argument `filePath`,
// 2.x names it `path`; both are read. OpenCode cannot ask the user from a plugin, so every governed
// decision is REFUSED (fail closed) instead of asked.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decideBashWrites, scanBashWrites } from '../policies/bash-control-plane';
import { decideBash, strictestDecision, type HookDecision } from '../policies/decision';
import {
  KEY_DIRECTORY_REASON,
  namesKeyDirectory,
  searchesKeyDirectory,
} from '../policies/key-guard';
import {
  decideControlPlaneWrite,
  featureOfPath,
  isGlobalKitConfig,
  repoRelative,
} from '../policies/write-guard';
import type { PolicyContext } from '../policies/types';

export type OpenCodeDecision = { kind: 'allow' } | { kind: 'deny'; reason: string };

// Asks are converted to refusals below, so the policies are evaluated as if a user could answer: the
// reason then names what would have needed approval.
const CONTEXT: PolicyContext = { interactive: true };
const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// OpenCode 2.x names its shell tool `shell`.
const SHELL_TOOLS = new Set(['bash', 'shell']);
const FILE_TOOLS = new Set(['write', 'edit', 'multiedit']);
const PATCH_TOOLS = new Set(['patch', 'apply_patch']);
const AUTOMATION_TOOLS = new Set(['automation_create', 'automation_update']);
// Image and video generation write their result to `path` when it is given.
const OUTPUT_TOOLS = new Set(['generate_image', 'generate_video']);
// A moved session resolves relative paths against another directory, which the guard cannot follow.
const SESSION_MOVE_TOOL = 'opencode_session_move';
const READ_ONLY_TOOLS = new Set([
  'read',
  'glob',
  'grep',
  'list',
  'todowrite',
  'todoread',
  'skill',
  'webfetch',
  'task',
  'lsp',
]);
const READ_ONLY_PROGRAMS = new Set([
  'cd',
  'cat',
  'head',
  'tail',
  'grep',
  'rg',
  'ls',
  'jq',
  'wc',
  'diff',
  'stat',
  'less',
]);
const OPENCODE_CONFIG_IN_TEXT =
  /(^|[\s'"=/<>:])(\.opencode(\/|$|[\s'"])|\.config\/opencode(\/|$|[\s'"])|opencode\.jsonc?($|[\s'";|&)]))/;

/** Whether the criteria lock of a feature exists. An invalid id or an unreadable state counts as locked. */
function featureLocked(root: string, featureId: string): boolean {
  if (!FEATURE_ID.test(featureId)) return true;
  try {
    return fs.existsSync(path.join(root, 'docs', 'plans', featureId, 'criteria-lock.json'));
  } catch {
    return true;
  }
}

/** OpenCode's own configuration, which loads this guard: editing it could switch the guard off. */
function openCodeConfigReason(rel: string | undefined, target: string): string | undefined {
  if (rel !== undefined) {
    if (
      rel === 'opencode.json' ||
      rel === 'opencode.jsonc' ||
      rel === '.opencode' ||
      rel.startsWith('.opencode/')
    ) {
      return `write to the OpenCode configuration ${rel}, which loads the kit guard`;
    }
    return undefined;
  }
  if (/(^|\/)\.config\/opencode(\/|$)/.test(target)) {
    return `write to the OpenCode configuration ${target}, which loads the kit guard`;
  }
  return undefined;
}

function refuseAsk(decision: HookDecision): OpenCodeDecision {
  if (decision.kind === 'allow') return { kind: 'allow' };
  if (decision.kind === 'deny') return { kind: 'deny', reason: decision.reason };
  return {
    kind: 'deny',
    reason: `${decision.reason} — this needs approval and the OpenCode adapter cannot ask, so it is refused (fail closed)`,
  };
}

function judgeTarget(root: string, target: unknown): OpenCodeDecision {
  if (typeof target !== 'string' || target === '') {
    return { kind: 'deny', reason: 'sdlc-guard: write target unknown — refusing (fail closed)' };
  }
  if (namesKeyDirectory(target)) return { kind: 'deny', reason: KEY_DIRECTORY_REASON };
  const rel = repoRelative(root, target);
  const config = openCodeConfigReason(rel, target);
  if (config !== undefined) return { kind: 'deny', reason: `sdlc-guard: ${config}` };
  if (rel === undefined && !isGlobalKitConfig(target)) return { kind: 'allow' };
  const feature = rel === undefined ? undefined : featureOfPath(rel);
  const locked = feature !== undefined && featureLocked(root, feature);
  return refuseAsk(decideControlPlaneWrite(rel ?? target, CONTEXT, locked, rel === undefined));
}

/** OpenCode 2.x expands a leading `~` in a file path (seen on 2.6.4); 1.x keeps it as a directory name. */
function expandHome(target: string): string {
  if (target !== '~' && !target.startsWith('~/')) return target;
  return path.join(os.homedir(), target.slice(1));
}

/**
 * A relative target is relative to the session directory, which can sit below the root, so `..` may land
 * inside the repository, and `~` can name the repository or the user configuration. The target is judged
 * as written and as it lands.
 */
function decideFileTarget(root: string, cwd: string, target: unknown): OpenCodeDecision {
  const asWritten = judgeTarget(root, target);
  if (asWritten.kind === 'deny' || typeof target !== 'string') return asWritten;
  return judgeTarget(root, path.resolve(cwd, expandHome(target)));
}

/** The first refusal among the targets. No target at all is refused too: the call writes somewhere unknown. */
function decideTargets(root: string, cwd: string, targets: unknown[]): OpenCodeDecision {
  for (const target of targets.length > 0 ? targets : [undefined]) {
    const decision = decideFileTarget(root, cwd, target);
    if (decision.kind === 'deny') return decision;
  }
  return { kind: 'allow' };
}

/** File paths named by a patch body (`*** Add|Update|Delete File: <path>`, `*** Move to: <path>`). */
function patchTargets(patchText: string): string[] {
  const out: string[] = [];
  for (const line of patchText.split('\n')) {
    const m = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/.exec(line.trim());
    if (m?.[1]) out.push(m[1].trim());
  }
  return out;
}

/** The command as the shell sees it: OpenCode runs it in `workdir`, which it offers in place of `cd`. */
function commandInWorkdir(args: Record<string, unknown>): string | undefined {
  const { command, workdir } = args;
  if (typeof command !== 'string') return undefined;
  if (workdir === undefined || workdir === null || workdir === '') return command;
  if (typeof workdir !== 'string') return undefined;
  return `cd '${workdir.replaceAll("'", "'\\''")}' && ${command}`;
}

function decideBashCommand(root: string, args: Record<string, unknown>): OpenCodeDecision {
  const command = commandInWorkdir(args);
  if (command === undefined) {
    return {
      kind: 'deny',
      reason: 'sdlc-guard: bash command or workdir unknown — refusing (fail closed)',
    };
  }
  if (OPENCODE_CONFIG_IN_TEXT.test(command)) {
    const programs = command.split(/[;&|\n]+/).map((part) => part.trim().split(/\s+/)[0] ?? '');
    const readOnly = !command.includes('>') && programs.every((p) => READ_ONLY_PROGRAMS.has(p));
    if (!readOnly) {
      return {
        kind: 'deny',
        reason:
          'sdlc-guard: shell command touches the OpenCode configuration, which loads the kit guard',
      };
    }
  }
  const scan = scanBashWrites(command);
  const writes = decideBashWrites(scan, (featureId) => featureLocked(root, featureId), CONTEXT);
  return refuseAsk(strictestDecision(decideBash(command, CONTEXT), writes));
}

/**
 * A scheduled shell action later runs without a model and never passes the shell hook, so it is judged
 * when it is created. A prompt or code action reaches its tools through hooked calls, so it needs no check.
 */
function decideAutomation(root: string, args: Record<string, unknown>): OpenCodeDecision {
  if (args.action === undefined) return { kind: 'allow' };
  const action = args.action as { type?: unknown; command?: unknown } | null;
  if (action?.type === 'shell') return decideBashCommand(root, { command: action.command });
  if (action?.type === 'prompt' || action?.type === 'code') return { kind: 'allow' };
  return { kind: 'deny', reason: 'sdlc-guard: automation action unknown — refusing (fail closed)' };
}

/**
 * The refusal for a read, list or search of the key directory, if any. grep's `pattern` is file content, not
 * a path. An unknown tool may use `path` for something else, so only a known one must send text.
 */
function readRefusal(tool: string, args: Record<string, unknown>): string | undefined {
  const glob = (tool === 'glob' ? args.pattern : args.include) ?? '';
  const bases = [args.filePath, args.file_path, args.path, args.paths].filter(
    (base) => base != null,
  );
  if (READ_ONLY_TOOLS.has(tool) && [glob, ...bases].some((value) => typeof value !== 'string')) {
    return 'sdlc-guard: read target unknown — refusing (fail closed)';
  }
  const isText = (value: unknown): value is string => typeof value === 'string';
  const globText = isText(glob) ? glob : '';
  const reachesKeys = ['', ...bases.flat().filter(isText)].some((base) =>
    searchesKeyDirectory(base, globText),
  );
  return reachesKeys ? KEY_DIRECTORY_REASON : undefined;
}

function decidePatch(root: string, cwd: string, args: Record<string, unknown>): OpenCodeDecision {
  const text = args.patchText ?? args.patch ?? args.input;
  if (typeof text !== 'string') {
    return { kind: 'deny', reason: 'sdlc-guard: patch body unknown — refusing (fail closed)' };
  }
  const targets = patchTargets(text);
  if (targets.length === 0) {
    return { kind: 'deny', reason: 'sdlc-guard: patch names no file — refusing (fail closed)' };
  }
  return decideTargets(root, cwd, targets);
}

/**
 * The guard's verdict for one OpenCode tool call. Pure apart from reading whether criteria locks exist.
 * `cwd` is the session directory that relative file paths resolve from; it defaults to the root.
 */
export function decideOpenCodeTool(
  root: string,
  tool: string,
  args: unknown,
  cwd = root,
): OpenCodeDecision {
  const a = (args ?? {}) as Record<string, unknown>;
  if (SHELL_TOOLS.has(tool)) return decideBashCommand(root, a);
  // Every spelling present is judged: a harmless `filePath` must not hide a hostile `path`.
  if (FILE_TOOLS.has(tool)) {
    return decideTargets(
      root,
      cwd,
      [a.filePath, a.path].filter((target) => target !== undefined),
    );
  }
  if (OUTPUT_TOOLS.has(tool)) {
    return a.path === undefined ? { kind: 'allow' } : decideFileTarget(root, cwd, a.path);
  }
  if (AUTOMATION_TOOLS.has(tool)) return decideAutomation(root, a);
  if (PATCH_TOOLS.has(tool)) return decidePatch(root, cwd, a);
  if (tool === SESSION_MOVE_TOOL) {
    return {
      kind: 'deny',
      reason:
        'sdlc-guard: moving the session changes where relative paths land — refusing (fail closed)',
    };
  }
  const refusal = readRefusal(tool, a);
  if (refusal !== undefined) return { kind: 'deny', reason: refusal };
  if (READ_ONLY_TOOLS.has(tool)) return { kind: 'allow' };
  // An unknown tool (an MCP tool, or a host tool added later) is governed only when it names a file.
  if (typeof a.filePath === 'string') return decideFileTarget(root, cwd, a.filePath);
  return { kind: 'allow' };
}
