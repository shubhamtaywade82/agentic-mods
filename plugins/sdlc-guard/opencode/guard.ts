// plugins/sdlc-guard/opencode/guard.ts
//
// sdlc-guard for OpenCode: wires OpenCode's `tool.execute.before` plugin hook to the SAME pure policies
// the Claude Code hooks use (../policies). This file holds no policy of its own beyond the OpenCode
// configuration rule below, which exists because OpenCode loads this guard from that configuration.
//
// Host contract (OpenCode plugin API, verified against opencode-ai 1.19.6):
//   - A plugin module exports async functions that receive `{ directory, worktree, ... }` and return hooks.
//   - `tool.execute.before(input, output)`: input = { tool, sessionID, callID }, output = { args }.
//     Throwing refuses the tool call; OpenCode records the error on the tool part and shows it to the
//     model. There is no way to ask the user from this hook, so every governed decision is REFUSED
//     (fail closed) instead of asked.
//   - OpenCode runs plugins with Bun, which loads this TypeScript file and its extensionless relative
//     imports directly from the kit's install (packages/cli/dist/plugins/sdlc-guard).
//
// Each refusal is appended to <directory>/.ai-kit/reports/host-denials.jsonl as one JSON object, so a
// run cannot claim nothing was refused. A failure to write that log never turns a refusal into an allow.

import fs from 'node:fs';
import path from 'node:path';
import { decideBashWrites, scanBashWrites } from '../policies/bash-control-plane';
import { decideBash, strictestDecision, type HookDecision } from '../policies/decision';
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
const FILE_TOOLS = new Set(['write', 'edit', 'multiedit']);
const PATCH_TOOLS = new Set(['patch', 'apply_patch']);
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
  /(^|[\s'"=/<>:])(\.opencode(\/|$|[\s'"])|opencode\.jsonc?($|[\s'";|&)]))/;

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

function decideFileTarget(root: string, target: unknown): OpenCodeDecision {
  if (typeof target !== 'string' || target === '') {
    return { kind: 'deny', reason: 'sdlc-guard: write target unknown — refusing (fail closed)' };
  }
  const rel = repoRelative(root, target);
  const config = openCodeConfigReason(rel, target);
  if (config !== undefined) return { kind: 'deny', reason: `sdlc-guard: ${config}` };
  if (rel === undefined && !isGlobalKitConfig(target)) return { kind: 'allow' };
  const feature = rel === undefined ? undefined : featureOfPath(rel);
  const locked = feature !== undefined && featureLocked(root, feature);
  return refuseAsk(decideControlPlaneWrite(rel ?? target, CONTEXT, locked, rel === undefined));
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

function decideBashCommand(root: string, command: unknown): OpenCodeDecision {
  if (typeof command !== 'string') {
    return { kind: 'deny', reason: 'sdlc-guard: bash command unknown — refusing (fail closed)' };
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

/** The guard's verdict for one OpenCode tool call. Pure apart from reading whether criteria locks exist. */
export function decideOpenCodeTool(root: string, tool: string, args: unknown): OpenCodeDecision {
  const a = (args ?? {}) as Record<string, unknown>;
  if (tool === 'bash') return decideBashCommand(root, a.command);
  if (FILE_TOOLS.has(tool)) return decideFileTarget(root, a.filePath);
  if (PATCH_TOOLS.has(tool)) {
    const text = a.patchText ?? a.patch ?? a.input;
    if (typeof text !== 'string') {
      return { kind: 'deny', reason: 'sdlc-guard: patch body unknown — refusing (fail closed)' };
    }
    const targets = patchTargets(text);
    if (targets.length === 0) {
      return { kind: 'deny', reason: 'sdlc-guard: patch names no file — refusing (fail closed)' };
    }
    for (const target of targets) {
      const d = decideFileTarget(root, target);
      if (d.kind === 'deny') return d;
    }
    return { kind: 'allow' };
  }
  if (READ_ONLY_TOOLS.has(tool)) return { kind: 'allow' };
  // An unknown tool (an MCP tool, or a host tool added later) is governed only when it names a file.
  if (typeof a.filePath === 'string') return decideFileTarget(root, a.filePath);
  return { kind: 'allow' };
}

function recordDenial(root: string, entry: Record<string, unknown>): void {
  try {
    const dir = path.join(root, '.ai-kit', 'reports');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'host-denials.jsonl'), JSON.stringify(entry) + '\n');
  } catch {
    // The refusal stands even when it cannot be logged.
  }
}

interface ToolInput {
  tool: string;
  sessionID?: string;
  callID?: string;
}

/** The OpenCode plugin. `kit host install opencode` registers it with a one-line re-export in .opencode/plugin/. */
export async function KitGuard(ctx: { directory: string; worktree?: string }) {
  const root = ctx.worktree ?? ctx.directory;
  return {
    'tool.execute.before': async (input: ToolInput, output: { args: unknown }): Promise<void> => {
      let decision: OpenCodeDecision;
      try {
        decision = decideOpenCodeTool(root, input.tool, output.args);
      } catch {
        decision = { kind: 'deny', reason: 'sdlc-guard: internal error — refusing (fail closed)' };
      }
      if (decision.kind === 'allow') return;
      recordDenial(root, {
        ts: new Date().toISOString(),
        host: 'opencode',
        tool: input.tool,
        sessionID: input.sessionID ?? null,
        callID: input.callID ?? null,
        decision: 'deny',
        reason: decision.reason,
      });
      throw new Error(`sdlc-guard (opencode): denied — ${decision.reason}`);
    },
  };
}
