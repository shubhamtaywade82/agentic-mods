// The kit bridge (roadmap Phase 3). Asks the Agentic SDLC Kit for the task-scoped engineering
// context of the files changed in this checkout, keeps the result in $.state, and shows the
// constitution's policy verdict. It never blocks a tool call: consumers read the verdict and
// decide. Mods have no MCP client, so the context comes from `kit context --json`.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'
import {
  CHANGED_FILES_ARGVS,
  KIT_CONTEXT_INSTALL_HINT,
  kitContextArgv,
  kitVerdictFor,
  parseChangedFiles,
  parseKitContext,
  profileRequiresConstitution,
  registerCommand,
  type KitContext,
} from '@agentic-mods/core'
import type { KitBridgeState } from '../types'

const GIT_TIMEOUT_MS = 15_000
const KIT_TIMEOUT_MS = 30_000
const TAIL_CHARS = 600

const IDLE: KitBridgeState = {
  status: 'idle',
  fetchedAt: null,
  reason: null,
  required: false,
  verdict: { verdict: 'unavailable', reason: 'no kit context has been fetched yet' },
  context: null,
  changedFiles: [],
}

const kitContext = atom({ plugin: 'kit-bridge', key: 'context' } as const, IDLE, {
  shape: 'kit-context-1',
})

// Refreshes must not overlap: a turn start during a slow refresh reuses the one in flight.
let inFlight: Promise<KitBridgeState> | null = null
let lastKey = ''

function tail(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > TAIL_CHARS ? `…${trimmed.slice(-TAIL_CHARS)}` : trimmed
}

async function changedFiles($: EngineInterface): Promise<string[]> {
  const listed: string[] = []
  for (const argv of CHANGED_FILES_ARGVS) {
    const res = await $.process.run([...argv], { timeoutMs: GIT_TIMEOUT_MS })
    if (res.exitCode === 0) listed.push(res.stdout ?? '')
  }
  return parseChangedFiles(listed.join('\n'))
}

function failureOf(exitCode: number, stderr: string, stdout: string): string {
  if (exitCode === 127 || /not found|ENOENT/i.test(stderr)) return KIT_CONTEXT_INSTALL_HINT
  return `kit context failed (exit ${exitCode}): ${tail(stderr || stdout)}`
}

function contextFrom(stdout: string): { context: KitContext | null; error: string | null } {
  const parsed = parseKitContext(stdout)
  return parsed.ok ? { context: parsed.value, error: null } : { context: null, error: parsed.error }
}

// The requirement, read from project.yml, so a project that requires a constitution still fails
// closed when the kit cannot be run.
async function requiredHint($: EngineInterface): Promise<boolean> {
  try {
    return profileRequiresConstitution(await $.fs.read('.ai-kit/project.yml'))
  } catch {
    return false
  }
}

async function fetchState($: EngineInterface): Promise<KitBridgeState> {
  const files = await changedFiles($)
  const res = await $.process.run(kitContextArgv(files), { timeoutMs: KIT_TIMEOUT_MS })
  const exitCode = res.exitCode ?? 1
  const stdout = res.stdout ?? ''
  const { context, error } =
    exitCode === 0
      ? contextFrom(stdout)
      : { context: null, error: failureOf(exitCode, res.stderr ?? '', stdout) }
  const hint = await requiredHint($)
  return {
    status: context === null ? 'unavailable' : 'ready',
    fetchedAt: new Date(await $.clock.now()).toISOString(),
    reason: error,
    required: context === null ? hint : context.constitution.required,
    verdict: kitVerdictFor(context, error, hint),
    context,
    changedFiles: files,
  }
}

function keyOf(files: readonly string[]): string {
  return files.join('\n')
}

/** Refreshes the context once; overlapping calls share the refresh already running. */
async function refresh($: EngineInterface): Promise<KitBridgeState> {
  if (inFlight !== null) return inFlight
  inFlight = (async () => {
    try {
      const next = await fetchState($)
      lastKey = keyOf(next.changedFiles)
      await update($, kitContext, () => next)
      showStatus($, next)
      return next
    } catch (cause) {
      const failed: KitBridgeState = {
        ...IDLE,
        status: 'unavailable',
        reason: cause instanceof Error ? cause.message : String(cause),
        required: await requiredHint($).catch(() => false),
        verdict: { verdict: 'unavailable', reason: 'the kit bridge failed; see reason' },
      }
      await update($, kitContext, () => failed)
      return failed
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

function showStatus($: EngineInterface, state: KitBridgeState): void {
  // Only a required constitution is worth a status line: an advisory one is not a claim anyone
  // needs to act on.
  const required = state.required
  $.ui.status(required ? `kit: ${state.verdict.verdict} — ${state.verdict.reason}` : undefined)
}

function renderState(state: KitBridgeState): string {
  const lines = [`kit constitution: ${state.verdict.verdict} — ${state.verdict.reason}`]
  if (state.context) {
    const c = state.context
    lines.push(`project: ${c.project.name} (${c.project.stacks.join(', ') || 'no stack declared'})`)
    lines.push(`changed files: ${state.changedFiles.length}, applicable rules: ${c.rules.length}`)
    for (const rule of c.rules.slice(0, 10)) lines.push(`  - ${rule.id} [${rule.mode}] ${rule.statement}`)
  }
  if (state.reason) lines.push(`reason: ${state.reason}`)
  return lines.join('\n')
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'kit-context',
      description: 'Refresh and show the Agentic SDLC Kit context and constitution verdict',
    })
    await refresh($)
    return next(e)
  })

  // A changed file list means the task moved on, so the context is stale. The refresh runs in the
  // background: a turn start has a short budget, and the context is advisory until it lands.
  on('turn.start', async ($, e, next) => {
    const files = await changedFiles($)
    if (keyOf(files) !== lastKey && inFlight === null) void refresh($).catch(() => undefined)
    return next(e)
  }).catch(async () => undefined)

  on('command.run', { command: 'kit-context' }, async ($) => {
    return { text: renderState(await refresh($)) }
  })

}

/** Read-only access for consumers: the last published state, or the idle state before any refresh. */
export async function currentKitState($: EngineInterface): Promise<KitBridgeState> {
  return read($, kitContext)
}
