import type { EngineInterface, On } from 'claude-code'

import {
  appendJsonLine,
  auditLine,
  decideProcess,
  isTrustedMod,
  loadConfig,
  stateRelativePath,
  truncate,
  registerCommand,
  stateWriteDenial,
} from '@agentic-mods/core'

const PLUGIN = 'mod-firewall'
const AUDIT_CAP = 500

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

function executableOf(argv: readonly string[]): string {
  return (argv[0] ?? '').replace(/^.*\//, '')
}

async function audit($: EngineInterface, record: Record<string, unknown>): Promise<void> {
  const path = stateRelativePath('audit/firewall.jsonl')
  let existing: string
  try {
    existing = await $.fs.read(path)
  } catch {
    existing = ''
  }
  await $.fs.write(path, appendJsonLine(existing, auditLine(record, Date.now()), AUDIT_CAP))
}

/** Decides an outbound target. Engine-originated and own requests always pass. */
async function decide(
  $: EngineInterface,
  kind: 'http' | 'process',
  origin: string,
  target: string,
  allowed: readonly string[],
): Promise<string | null> {
  if (origin === 'engine' || isTrustedMod(origin)) return null
  const config = (await loadConfig((path) => $.fs.read(path))).value.firewall
  const isAllowed = allowed.includes(target)
  await audit($, { plugin: PLUGIN, kind, origin, target, allowed: isAllowed, mode: config.mode })
  if (isAllowed || config.mode === 'observe') return null
  const message = `mod-firewall: ${origin} may not ${kind === 'http' ? 'reach' : 'start'} ${target}. Add it to .agentic-mods/config.json under firewall to allow it.`
  if (config.mode === 'warn') {
    $.ui.toast(truncate(message, 180))
    return null
  }
  return message
}

/**
 * A program a mod wants to start, through `process.run` or `process.spawn`. The process policy
 * judges every launch except the engine's own. Trusting a mod exempts it from the allowlist, never
 * from the destructive-operation rules.
 */
async function judgeLaunch(
  $: EngineInterface,
  origin: string,
  argv: readonly string[],
): Promise<string | null> {
  if (origin !== 'engine') {
    const policy = decideProcess(argv)
    if (policy.kind !== 'allow') {
      await audit($, {
        plugin: PLUGIN,
        kind: 'process',
        origin,
        target: executableOf(argv),
        allowed: false,
        mode: 'policy',
        reason: policy.reason,
      })
      return `mod-firewall: ${policy.reason}`
    }
  }
  return decide(
    $,
    'process',
    origin,
    executableOf(argv),
    (await loadConfig((path) => $.fs.read(path))).value.firewall.allowProcesses,
  )
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'firewall',
      description: 'Show recent network and process decisions made for other mods',
    })
    return next(e)
  })

  on('command.run', { command: 'firewall' }, async ($) => {
    const path = stateRelativePath('audit/firewall.jsonl')
    try {
      const lines = (await $.fs.read(path)).split('\n').filter((line) => line.length > 0)
      return { text: lines.slice(-20).join('\n') || 'No decisions recorded yet.' }
    } catch {
      return { text: 'No decisions recorded yet.' }
    }
  })

  on('http.fetch', async ($, e, next) => {
    const denial = await decide(
      $,
      'http',
      next.origin.plugin,
      hostOf(e.url),
      (await loadConfig((path) => $.fs.read(path))).value.firewall.allowHosts,
    )
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'mod-firewall failed closed on an outbound request.' },
  )

  on('process.run', async ($, e, next) => {
    const denial = await judgeLaunch($, next.origin.plugin, e.argv)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'mod-firewall failed closed on a process launch.' },
  )

  // `$.process.open` and `$.process.send` are raised here too.
  on('process.spawn', async function* ($, e, next) {
    const denial = await judgeLaunch($, next.origin.plugin, e.argv)
    if (denial !== null) return { deny: denial }
    return yield* next(e)
  }).catch(async function* (_$, e, next) {
    if (next.called) return yield* next(e)
    return { deny: 'mod-firewall failed closed on a process launch.' }
  })

  // Every path `$.fs.remove`, `rename` and `copy` change is raised here as well. No configuration is
  // read: a write rule that the written file could switch off would protect nothing.
  on('fs.write', async ($, e, next) => {
    const origin = next.origin.plugin
    const denial = stateWriteDenial(origin, e.path)
    if (denial === null) return next(e)
    // The refusal stands whether or not it can be recorded.
    try {
      await audit($, { plugin: PLUGIN, kind: 'write', origin, target: e.path, allowed: false })
    } catch {
      $.ui.toast('mod-firewall: a refused write could not be recorded.')
    }
    return { deny: `mod-firewall: ${denial}` }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'mod-firewall failed closed on a file write.' },
  )
}
