import type { EngineInterface, On } from 'claude-code'

import {
  type AgenticConfig,
  appendJsonLine,
  auditLine,
  declaredCommands,
  declaredHosts,
  decideProcess,
  grantCovers,
  grantOf,
  isExemptOrigin,
  loadConfig,
  type Mode,
  stateRelativePath,
  truncate,
  registerCommand,
  stateWriteDenial,
  settingsWriteDenial,
  gitWriteDenial,
  allowancesFrom,
  ALLOWANCE_SETTING,
  type Allowances,
} from '@agentic-mods/core'

const PLUGIN = 'mod-firewall'
const AUDIT_CAP = 500

type Origin = { plugin: string; tier: string }

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

async function appendAudit($: EngineInterface, record: Record<string, unknown>): Promise<void> {
  const path = stateRelativePath('audit/firewall.jsonl')
  let existing: string
  try {
    existing = await $.fs.read(path)
  } catch {
    existing = ''
  }
  await $.fs.write(path, appendJsonLine(existing, auditLine(record, Date.now()), AUDIT_CAP))
}

// `$.fs.write` replaces the whole file, so the appends of one session take turns.
let lastAudit: Promise<unknown> = Promise.resolve()

async function audit($: EngineInterface, record: Record<string, unknown>): Promise<void> {
  const write = lastAudit.then(() => appendAudit($, record))
  lastAudit = write.catch(() => undefined)
  await write
}

async function firewallConfig($: EngineInterface): Promise<AgenticConfig> {
  return (await loadConfig((path) => $.fs.read(path))).value
}

/**
 * What the person and managed policy allow, or null when their settings cannot be read. The
 * repository's settings and config are never asked.
 */
async function allowances($: EngineInterface): Promise<Allowances | null> {
  try {
    return allowancesFrom([
      await $.settings.read({ source: 'user' }),
      await $.settings.read({ source: 'policy' }),
    ])
  } catch {
    return null
  }
}

/** A parsed operator file, or null when it is absent or not JSON. */
async function operatorFile($: EngineInterface, name: string): Promise<unknown> {
  try {
    return JSON.parse(await $.fs.read(stateRelativePath(name)))
  } catch {
    return null
  }
}

/** Whether the mod's own grant covers this launch. */
async function isGranted(
  $: EngineInterface,
  origin: string,
  argv: readonly string[],
  config: AgenticConfig,
): Promise<boolean> {
  const grant = grantOf(origin)
  const file = grant.commandsIn
  let declared: readonly (readonly string[])[] = []
  if (file === 'config.json') {
    declared = Object.values(config.evidence.commands).flatMap((list) => list ?? [])
  } else if (file !== undefined) {
    declared = declaredCommands(file, await operatorFile($, file))
  }
  return grantCovers(grant, argv, declared)
}

/**
 * Records one decision about a mod and answers with the refusal. Only `observe` lets a problem
 * pass: `warn` refuses what `enforce` refuses and also says so on screen.
 */
async function rule(
  $: EngineInterface,
  mode: Mode,
  record: { kind: 'http' | 'process'; origin: string; target: string },
  problem: string | null,
): Promise<string | null> {
  await audit($, { plugin: PLUGIN, ...record, allowed: problem === null, mode })
  if (problem === null || mode === 'observe') return null
  const message = `mod-firewall: ${record.origin} ${problem}. To allow it, list it in ~/.claude/settings.json under ${ALLOWANCE_SETTING}.`
  if (mode === 'warn') $.ui.toast(truncate(message, 180))
  return message
}

/**
 * A program a mod wants to start, through `process.run` or `process.spawn`. Being granted a program
 * exempts a mod from the allowlist, never from the destructive-operation rules.
 */
async function judgeLaunch(
  $: EngineInterface,
  origin: Origin,
  argv: readonly string[],
  env: Readonly<Record<string, string>> | undefined,
): Promise<string | null> {
  if (isExemptOrigin(origin)) return null
  // The whole of `argv[0]`: a path is not the program of the same name.
  const target = argv[0] ?? ''
  const policy = decideProcess(argv)
  if (policy.kind !== 'allow') {
    await audit($, {
      plugin: PLUGIN,
      kind: 'process',
      origin: origin.plugin,
      target,
      allowed: false,
      mode: 'policy',
      reason: policy.reason,
    })
    return `mod-firewall: ${policy.reason}`
  }
  const config = await firewallConfig($)
  const { mode } = config.firewall
  const { allowEnv, allowProcesses } = (await allowances($)) ?? allowancesFrom([])
  const variables = Object.keys(env ?? {}).filter((name) => !allowEnv.includes(name))
  const allowed =
    allowProcesses.includes(target) || (await isGranted($, origin.plugin, argv, config))
  let problem: string | null = allowed ? null : `may not start ${target}`
  if (variables.length > 0) {
    problem = `may not start ${target} with ${variables.join(', ')} set`
  }
  return rule($, mode, { kind: 'process', origin: origin.plugin, target }, problem)
}

/** An outbound request a mod wants to make. */
async function judgeRequest(
  $: EngineInterface,
  origin: Origin,
  url: string,
  socketPath: string | undefined,
  mode: Mode,
): Promise<string | null> {
  const target = hostOf(url)
  const { allowHosts, allowSockets } = (await allowances($)) ?? allowancesFrom([])
  let allowed = allowHosts.includes(target)
  if (!allowed && grantOf(origin.plugin).declaredHosts) {
    allowed = declaredHosts(await operatorFile($, 'observability.json')).includes(target)
  }
  let problem: string | null = allowed ? null : `may not reach ${target}`
  if (socketPath !== undefined && !allowSockets.includes(socketPath)) {
    problem = `may not reach ${target} over the socket ${socketPath}`
  }
  return rule($, mode, { kind: 'http', origin: origin.plugin, target }, problem)
}

function describeAllowances(found: Allowances | null): string {
  if (found === null) return 'Your settings could not be read, so nothing beyond the grants is allowed.'
  const listed = (values: readonly string[]): string => values.join(', ') || 'none'
  return `Allowed by your settings: hosts ${listed(found.allowHosts)}; programs ${listed(found.allowProcesses)}; variables ${listed(found.allowEnv)}; sockets ${listed(found.allowSockets)}.`
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'firewall',
      description: 'Show what your settings allow other mods, and recent decisions about them',
    })
    return next(e)
  })

  on('command.run', { command: 'firewall' }, async ($) => {
    const path = stateRelativePath('audit/firewall.jsonl')
    const allowed = describeAllowances(await allowances($))
    let decisions = ''
    try {
      const lines = (await $.fs.read(path)).split('\n').filter((line) => line.length > 0)
      decisions = lines.slice(-20).join('\n')
    } catch {
      // no audit file yet
    }
    return { text: `${allowed}\n${decisions || 'No decisions recorded yet.'}` }
  })

  on('http.fetch', async ($, e, next) => {
    if (isExemptOrigin(next.origin)) return next(e)
    const { mode } = (await firewallConfig($)).firewall
    const denial = await judgeRequest($, next.origin, e.url, e.init?.socketPath, mode)
    if (denial !== null) return { deny: denial }
    // A followed redirect is a request nothing judged. The mod gets the 3xx and asks again.
    return mode === 'observe' ? next(e) : next({ ...e, init: { ...e.init, redirect: 'manual' } })
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'mod-firewall failed closed on an outbound request.' },
  )

  on('process.run', async ($, e, next) => {
    const denial = await judgeLaunch($, next.origin, e.argv, e.init?.env)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'mod-firewall failed closed on a process launch.' },
  )

  // `$.process.open` and `$.process.send` are raised here too.
  on('process.spawn', async function* ($, e, next) {
    const denial = await judgeLaunch($, next.origin, e.argv, e.env)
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
    const configDir = await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)
    const denial =
      stateWriteDenial(origin, e.path) ??
      settingsWriteDenial(origin, e.path, configDir) ??
      gitWriteDenial(origin, e.path)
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
