// plugins/sdlc-guard/opencode/guard.ts
//
// sdlc-guard for OpenCode: the plugin entry that routes every tool call through decide.ts, which applies
// the SAME pure policies the Claude Code hooks use. `kit host install opencode` loads it with a one-line
// re-export of the default export, placed in .opencode/plugin/.
//
// Host contract, verified against opencode-ai 1.19.6 and 2.6.4. One default export serves both majors:
//   - 1.x calls `server(ctx)` with `{ directory, worktree, ... }` and uses the hooks it returns:
//     `tool.execute.before(input, output)` (input = { tool, sessionID, callID }, output = { args }) and
//     `shell.env(input, output)`, whose output.env reaches the shell. It also calls `setup` with an api
//     that has no hooks, so `setup` must stay a no-op there.
//   - 2.x calls `setup(api)` and ignores `server`. `api.tool.hook('execute.before', fn)` gets
//     `{ tool, sessionID, id, input }` and `api.shell.hook('create.before', fn)` gets a writable `env`.
//   - Throwing refuses the tool call, and a plugin cannot ask the user, so every governed decision is refused.
//   - OpenCode runs plugins with Bun, which loads this TypeScript file and its extensionless relative
//     imports directly from the kit's install (packages/cli/dist/plugins/sdlc-guard).
//
// Each refusal is appended to <root>/.ai-kit/reports/host-denials.jsonl as one JSON object, so a run
// cannot claim nothing was refused. A failure to write that log never turns a refusal into an allow.

import fs from 'node:fs';
import path from 'node:path';
import { decideOpenCodeTool, type OpenCodeDecision } from './decide';

// A shell the agent starts declares its host, so a human-only kit command refuses it instead of running as
// the undeclared human the CLI assumes (ADR-0021).
const KIT_HOST = 'opencode';

interface ToolCall {
  tool: string;
  sessionID?: string;
  callID?: string;
}

interface OpenCode2Api {
  location: { directory: string; project?: { directory?: string; canonical?: string } };
  tool?: {
    hook: (
      name: 'execute.before',
      fn: (event: ToolCall & { id?: string; input: unknown }) => void,
    ) => void;
  };
  shell?: {
    hook: (name: 'create.before', fn: (event: { env: Record<string, string> }) => void) => void;
  };
}

/**
 * Every directory the session may be rooted at. OpenCode 1.x reports a worktree of "/" outside git, and a
 * session started in a subdirectory or a linked worktree is rooted away from the repository that holds
 * `.ai-kit`; judging against one wrong root would let a write into kit state through.
 */
function guardRoots(...dirs: Array<string | undefined>): string[] {
  return [...new Set(dirs.filter((dir): dir is string => typeof dir === 'string' && dir !== ''))];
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

/** `cwd` is the directory the session runs in, which relative file paths resolve from. */
interface Session {
  roots: string[];
  cwd: string;
}

/** Throws, and logs, when any root judges the call denied. Both OpenCode plugin APIs end up here. */
function enforce(session: Session, call: ToolCall, output: { args: unknown }): void {
  for (const root of session.roots) {
    let decision: OpenCodeDecision;
    try {
      decision = decideOpenCodeTool(root, call.tool, output.args, session.cwd);
    } catch {
      decision = { kind: 'deny', reason: 'sdlc-guard: internal error — refusing (fail closed)' };
    }
    if (decision.kind === 'allow') continue;
    recordDenial(root, {
      ts: new Date().toISOString(),
      host: 'opencode',
      tool: call.tool,
      sessionID: call.sessionID ?? null,
      callID: call.callID ?? null,
      decision: 'deny',
      reason: decision.reason,
    });
    throw new Error(`sdlc-guard (opencode): denied — ${decision.reason}`);
  }
}

/** The OpenCode 1.x entry. Also exported by name for installs that re-export `KitGuard`. */
export async function KitGuard(ctx: { directory: string; worktree?: string }) {
  const session = { roots: guardRoots(ctx.worktree, ctx.directory), cwd: ctx.directory };
  return {
    'tool.execute.before': async (input: ToolCall, output: { args: unknown }): Promise<void> =>
      enforce(session, input, output),
    'shell.env': async (
      _input: unknown,
      output: { env: Record<string, string> },
    ): Promise<void> => {
      output.env.KIT_HOST = KIT_HOST;
    },
  };
}

/** The OpenCode 2.x entry. */
function setup(api: OpenCode2Api): void {
  if (typeof api.tool?.hook !== 'function') return;
  const { directory, project } = api.location;
  const session = {
    roots: guardRoots(project?.directory, directory, project?.canonical),
    cwd: directory,
  };
  api.tool.hook('execute.before', (event) =>
    enforce(
      session,
      { tool: event.tool, sessionID: event.sessionID, callID: event.id },
      { args: event.input },
    ),
  );
  if (typeof api.shell?.hook !== 'function') return;
  api.shell.hook('create.before', (event) => {
    event.env.KIT_HOST = KIT_HOST;
  });
}

export default { id: 'kit-guard', server: KitGuard, setup };
