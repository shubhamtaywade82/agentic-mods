import type { EngineInterface, On } from 'claude-code'

import {
  analyzeCommand,
  secretFileReads,
  isProtectedPath,
  loadConfig,
  type AgenticConfig,
  sortDangers,
  shortCode,
  stateRelativePath,
  auditLine,
  appendJsonLine,
  registerCommand,
} from '@agentic-mods/core'

const PLUGIN = 'command-guard'

type Judgement = { kind: 'allow' } | { kind: 'deny'; text: string } | { kind: 'ask'; text: string }

const ALLOW: Judgement = { kind: 'allow' }

async function configOf($: EngineInterface): Promise<AgenticConfig> {
  const loaded = await loadConfig((path) => $.fs.read(path))
  return loaded.value
}

async function blockedCount($: EngineInterface): Promise<number> {
  return Number((await $.store.get('blocked')) ?? 0)
}

async function recordBlock($: EngineInterface, tool: string, reason: string): Promise<void> {
  await $.store.set('blocked', (await blockedCount($)) + 1)
  const path = stateRelativePath('audit/command-guard.jsonl')
  let existing: string
  try {
    existing = await $.fs.read(path)
  } catch {
    existing = ''
  }
  await $.fs.write(
    path,
    appendJsonLine(
      existing,
      auditLine({ plugin: PLUGIN, tool, decision: 'deny', reason }, Date.now()),
      500,
    ),
  )
}

/** `check` runs in tool.check and asks through the dialog; `call` runs in tool.call and asks for a typed code. */
async function judgeCommand(
  $: EngineInterface,
  command: string,
  phase: 'check' | 'call',
): Promise<Judgement> {
  const analysis = analyzeCommand(command)
  const [top] = sortDangers(analysis.dangers)
  if (top === undefined) return ALLOW
  if (top.level === 'always-block') {
    return { kind: 'deny', text: `command-guard: refused, ${top.reason}. The command was not run.` }
  }

  // The stricter hold during an incident is incident-timeline's, which this mod depends on.
  const tier = (await configOf($)).guard.confirmTier

  const reasons = analysis.dangers.map((hit) => hit.reason).join('; ')
  switch (tier) {
    case 'always-block':
      return {
        kind: 'deny',
        text: `command-guard: this tier never runs confirm-level commands. ${reasons}.`,
      }
    case 'preview-only':
      return {
        kind: 'deny',
        text: `command-guard: held for the person, not run. Command: ${command}. Reason: ${reasons}.`,
      }
    case 'button':
      // Put to Claude Code's own permission dialog from tool.check, so other guards' asks about
      // the same command share one dialog instead of each opening its own.
      return { kind: 'ask', text: `command-guard: ${reasons}. Run ${command}?` }
    case 'typed-code': {
      if (phase === 'check') return ALLOW
      const code = await shortCode(command, 6)
      const answer = await $.ui.ask(`${reasons}\nTo run it, type ${code}. Command: ${command}`)
      return answer.trim().toUpperCase() === code
        ? ALLOW
        : { kind: 'deny', text: 'command-guard: the confirmation code did not match; nothing ran.' }
    }
  }
}

async function protectedDenial(
  $: EngineInterface,
  tool: string,
  path: string,
): Promise<string | null> {
  const config = await configOf($)
  if (!isProtectedPath(path, config.guard.protectedPaths, config.guard.protectedExceptions))
    return null
  const text = `command-guard: ${path} is a protected secret file. Change it yourself, or add an exception in .agentic-mods/config.json.`
  await recordBlock($, tool, text)
  return text
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'guard',
      description: "Show command-guard's settings, config problems and blocks this session",
    })
    return next(e)
  })

  on('command.run', { command: 'guard' }, async ($) => {
    const loaded = await loadConfig((path) => $.fs.read(path))
    const lines = [
      `command-guard: confirm tier ${loaded.value.guard.confirmTier}`,
      `blocked this session: ${await blockedCount($)}`,
      ...loaded.errors.map((message) => `config: ${message}`),
    ]
    return { text: lines.join('\n') }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const config = await configOf($)
    const reads = secretFileReads(
      e.command,
      config.guard.protectedPaths,
      config.guard.protectedExceptions,
    )
    if (reads.length > 0) {
      const text = `command-guard: ${reads.join(', ')} is a protected secret file and this command would read it. Read it yourself, or add an exception in .agentic-mods/config.json.`
      await recordBlock($, 'Bash', text)
      return { deny: text }
    }
    // A 'button' ask was already answered in tool.check: reaching here means it was approved.
    const judgement = await judgeCommand($, e.command, 'call')
    if (judgement.kind === 'deny') {
      await recordBlock($, 'Bash', judgement.text)
      return { deny: judgement.text }
    }
    return next(e)
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'command-guard failed closed: the command was not judged.' },
  )

  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    const input = e.input as { command?: unknown }
    if (typeof input.command !== 'string') return next(e)
    const judgement = await judgeCommand($, input.command, 'check')
    if (judgement.kind !== 'ask') return next(e)
    return { decision: 'ask', reason: judgement.text }
  }).catch(async () => ({
    decision: 'deny',
    reason: 'command-guard failed closed: the command was not judged.',
  }))

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const denial = await protectedDenial($, 'Edit', e.file_path)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'command-guard failed closed on Edit.' },
  )

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const denial = await protectedDenial($, 'Write', e.file_path)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'command-guard failed closed on Write.' },
  )

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const denial = await protectedDenial($, 'Read', e.file_path)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'command-guard failed closed on Read.' },
  )
}
