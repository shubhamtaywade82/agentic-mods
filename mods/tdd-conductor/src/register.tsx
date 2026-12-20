import { atom, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import {
  classifyFailure,
  featureRunIsActive,
  featureRunsDirFor,
  kitIsTestPath,
  kitProductionWriteAllowed,
  kitStateRootArgv,
  kitTddWriteVerdict,
  parseKitStateRoot,
  parseTddStrictness,
  type KitTddStrictness,
  nextTddGatePhase,
  stateRelativePath,
  type TddGatePhase,
  truncate,
  normalizePath,
  registerCommand,
} from '@agentic-mods/core'
import type { GateState } from '../types'

const IDLE: GateState = { verdict: 'UNKNOWN', phase: 'idle', reason: 'no TDD cycle started' }
const gate = atom({ plugin: 'tdd-conductor', key: 'gate' } as const, IDLE, { shape: 'gate-1' })

async function commandOf($: EngineInterface): Promise<string[] | null> {
  try {
    const parsed = JSON.parse(await $.fs.read(stateRelativePath('tdd.json'))) as {
      command?: unknown
    }
    if (
      Array.isArray(parsed.command) &&
      parsed.command.length > 0 &&
      parsed.command.every((item) => typeof item === 'string')
    ) {
      return [...(parsed.command as string[])]
    }
  } catch {
    // no configuration: the caller reports it
  }
  return null
}

async function phaseOf($: EngineInterface): Promise<TddGatePhase> {
  const value = await $.store.get('phase')
  return value === 'red' || value === 'green' || value === 'refactor' || value === 'complete'
    ? value
    : 'idle'
}

async function publish(
  $: EngineInterface,
  phase: TddGatePhase,
  verdict: GateState['verdict'],
  reason: string,
): Promise<void> {
  await $.store.set('phase', phase)
  await update($, gate, () => ({ verdict, phase, reason: truncate(reason, 200) }))
}

/** Runs the configured test command for one file. Output is returned for classification. */
async function runTests(
  $: EngineInterface,
  testPath: string,
): Promise<{ exitCode: number; stdout: string; stderr: string } | string> {
  const command = await commandOf($)
  if (command === null)
    return 'No test command configured. Add {"command": [...]} to .agentic-mods/tdd.json.'
  // A leading dash would reach the test runner as a flag, not a path.
  if (testPath.startsWith('-')) return `Not a test path: ${testPath}`
  try {
    const result = await $.process.run([...command, normalizePath(testPath)], {
      timeoutMs: 600_000,
    })
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    return `Could not run the test command: ${error instanceof Error ? error.message : 'unknown error'}`
  }
}

async function strictnessOf($: EngineInterface): Promise<KitTddStrictness> {
  try {
    const parsed = JSON.parse(await $.fs.read(stateRelativePath('tdd.json'))) as {
      strictness?: unknown
    }
    return parseTddStrictness(parsed.strictness)
  } catch {
    return 'advisory'
  }
}

const GOVERNED_TTL_MS = 60_000
const MAX_RUN_FILES = 20

/**
 * Whether a Kit feature or fix run has an unfinished task, cached for a minute. The Kit says
 * where its state lives (`kit state-root`); without a kit the repository-local default is read.
 * No run directory means no governed run.
 */
async function governedRunActive($: EngineInterface): Promise<boolean> {
  const now = await $.clock.now()
  const cached = (await $.store.get('governed')) as { at: number; active: boolean } | undefined
  if (cached !== undefined && now - cached.at < GOVERNED_TTL_MS) return cached.active
  let answer = null
  try {
    const res = await $.process.run(kitStateRootArgv(), { timeoutMs: 5000 })
    const parsed = parseKitStateRoot(res.exitCode, res.stdout ?? '')
    if (parsed.ok) answer = parsed.value
  } catch {
    // no kit on PATH: read the repository-local default below
  }
  const dir = featureRunsDirFor(answer)
  let active = false
  try {
    const files = (await $.fs.list(dir)).filter(
      (e) => e.kind === 'file' && e.name.endsWith('.json'),
    )
    for (const file of files.slice(0, MAX_RUN_FILES)) {
      if (featureRunIsActive(await $.fs.read(`${dir}/${file.name}`).catch(() => '?'))) {
        active = true
        break
      }
    }
  } catch {
    active = false
  }
  await $.store.set('governed', { at: now, active })
  return active
}

/** Which write rule this build enforces outside a cycle; `/tdd-cycle status` reports it. */
const WRITE_RULE =
  kitTddWriteVerdict !== null
    ? 'Write rule: with no cycle in progress, production writes are advised, not refused (Kit ADR-0052), unless a Kit run is active or strictness is lockdown.'
    : 'Write rule: production writes need a verified RED or REFACTOR (this Kit has no write verdict yet).'

const DENIAL = (path: string, phase: string): string =>
  `tdd-conductor: ${path} is production code, and the cycle is ${phase}. Write a failing test first (/tdd-cycle red <test>), or record an exception with /tdd-cycle exception <reason>.`

/**
 * Kit ADR-0052: with a Kit that ships tddWriteVerdict, a write with no cycle in progress is advised
 * (a toast, the write proceeds) unless a governed run is active or strictness is lockdown. With an
 * older Kit the previous rule applies: production writes only after RED or during REFACTOR.
 */
async function guardProduction($: EngineInterface, path: string): Promise<string | null> {
  if (kitIsTestPath(path)) return null
  const phase = await phaseOf($)
  if (kitTddWriteVerdict !== null) {
    const verdict = kitTddWriteVerdict(phase, {
      strictness: await strictnessOf($),
      governedRunActive: await governedRunActive($),
    })
    if (verdict.verdict === 'allow') return null
    if (verdict.verdict === 'advise') {
      $.ui.toast(`tdd-conductor: ${verdict.reason}`)
      return null
    }
  } else if (kitProductionWriteAllowed(phase)) {
    return null
  }
  if ((await $.store.get('exception')) === true) return null
  return DENIAL(path, phase)
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'tdd-cycle',
      description:
        'TDD cycle: /tdd-cycle red|green|refactor|complete <test path>, /tdd-cycle exception <reason>, /tdd-cycle status',
    })
    return next(e)
  })

  on('command.run', { command: 'tdd-cycle' }, async ($, e) => {
    const [subcommand = 'status', ...rest] = e.args
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0)
    const phase = await phaseOf($)

    if (subcommand === 'status') {
      return {
        text: [
          `TDD phase: ${phase}${(await $.store.get('exception')) === true ? ' (exception recorded)' : ''}`,
          WRITE_RULE,
        ].join('\n'),
      }
    }

    if (subcommand === 'exception') {
      const reason = rest.join(' ').trim()
      if (reason === '') return { text: 'Usage: /tdd-cycle exception <reason>' }
      await $.store.set('exception', true)
      const logPath = stateRelativePath('tdd-exceptions.log')
      const earlier = await $.fs.read(logPath).catch(() => '')
      await $.fs.write(
        logPath,
        `${earlier}${new Date(await $.clock.now()).toISOString()} ${truncate(reason, 300)}\n`,
      )
      return { text: 'Exception recorded: production edits are allowed until the next RED.' }
    }

    const testPath = rest.join(' ')

    if (subcommand === 'red') {
      if (testPath === '') return { text: 'Usage: /tdd-cycle red <test path>' }
      const run = await runTests($, testPath)
      if (typeof run === 'string') return { text: run }
      await $.store.set('exception', false)
      const kind = classifyFailure(run.stdout, run.stderr)
      if (run.exitCode === 0) {
        await publish($, phase, 'UNKNOWN', 'the test passed: RED needs a failing test')
        return {
          text: 'RED rejected: the test passed. Write a test that fails for the missing behavior.',
        }
      }
      if (kind !== 'behavioral') {
        await publish($, phase, 'UNKNOWN', `RED rejected: the failure is ${kind}, not behavioral`)
        return {
          text: `RED rejected: the failure is ${kind}. Fix the environment or compile error first.`,
        }
      }
      const transition = nextTddGatePhase(phase, 'red-verified')
      if (!transition.ok) return { text: transition.reason }
      await publish($, transition.phase, 'PASS', `RED verified: ${testPath}`)
      return {
        text: `RED verified: ${testPath} fails for a behavioral reason. Implement the minimum to pass it.`,
      }
    }

    if (subcommand === 'green') {
      if (testPath === '') return { text: 'Usage: /tdd-cycle green <test path>' }
      const transition = nextTddGatePhase(phase, 'green-verified')
      if (!transition.ok) return { text: transition.reason }
      const run = await runTests($, testPath)
      if (typeof run === 'string') return { text: run }
      if (run.exitCode !== 0) {
        await publish($, phase, 'FAIL', `GREEN not reached: ${testPath} still fails`)
        return { text: `GREEN not reached: ${testPath} still fails.` }
      }
      const label = transition.phase === 'refactor' ? 'REFACTOR verified' : 'GREEN verified'
      await publish($, transition.phase, 'PASS', `${label}: ${testPath}`)
      return { text: `${label}: ${testPath} passes.` }
    }

    if (subcommand === 'refactor') {
      const transition = nextTddGatePhase(phase, 'refactor')
      if (!transition.ok) return { text: transition.reason }
      await publish(
        $,
        transition.phase,
        'UNKNOWN',
        'REFACTOR started: run /tdd-cycle green <test> to confirm it stays green',
      )
      return {
        text: 'REFACTOR started. Keep behavior unchanged; confirm with /tdd-cycle green <test path>.',
      }
    }

    if (subcommand === 'complete') {
      const transition = nextTddGatePhase(phase, 'complete')
      if (!transition.ok) return { text: transition.reason }
      await publish($, transition.phase, 'PASS', 'cycle complete')
      return { text: 'Cycle complete.' }
    }

    return {
      text: 'Usage: /tdd-cycle red|green|refactor|complete <test path> | /tdd-cycle exception <reason> | /tdd-cycle status',
    }
  })

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const denial = await guardProduction($, e.file_path)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'tdd-conductor failed closed on Edit.' },
  )

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const denial = await guardProduction($, e.file_path)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'tdd-conductor failed closed on Write.' },
  )

  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const denial = await guardProduction($, e.notebook_path)
    return denial === null ? next(e) : { deny: denial }
  }).catch((_$, e, next) =>
    next.called ? next(e) : { deny: 'tdd-conductor failed closed on NotebookEdit.' },
  )
}
