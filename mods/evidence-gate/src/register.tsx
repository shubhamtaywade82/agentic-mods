import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import {
  parseStrengthVerdict,
  strengthGate,
  type AgenticConfig,
  analyzeCommand,
  appendCapped,
  CHECKS,
  type CheckName,
  type CheckRecord,
  type CheckStatus,
  currentHead,
  describeDecision,
  evaluateChecks,
  type GitRunner,
  fingerprintFiles,
  gateDecision,
  isCheckName,
  loadConfig,
  overallVerdict,
  type Verdict,
  violation,
  workingTreeChanges,
  registerCommand,
  detectStrengthCommand,
  type MutationTool,
  mutableFilesOf,
  mutationToolOfArgv,
  parseStrengthOutput,
  resolveStrengthStatus,
  strengthFileArgs,
  strengthTrend,
  type StrengthRun,
} from '@agentic-mods/core'
import type { EvidenceStatus, StrengthVerdict } from '../types'
import { band, card, chip, empty, header, verdictLook } from '../../../packages/core/src/ui'

const PANE = 'evidence-gate'
const MAX_RECORDS = 50
const MAX_TIMEOUT_MS = 600_000
/** Mutation runs sit after the test check in the chain; everything else keeps its order. */
const CHECK_ORDER: readonly CheckName[] = ['build', 'test', 'strength', 'lint', 'typecheck', 'security']

const IDLE: EvidenceStatus = { overall: 'UNKNOWN', checks: [], fingerprint: null }
const STRENGTH_IDLE: StrengthVerdict = {
  verdict: 'UNKNOWN',
  score: null,
  threshold: null,
  tool: null,
  reason: 'no strength run recorded; run /evidence-strength',
}
const strength = atom({ plugin: 'evidence-gate', key: 'strength' } as const, STRENGTH_IDLE, {
  shape: 'strength-1',
})
const status = atom({ plugin: 'evidence-gate', key: 'status' } as const, IDLE, {
  shape: 'status-1',
})

type Snapshot = {
  config: AgenticConfig
  configured: boolean
  statuses: CheckStatus[]
  overall: Verdict
  fingerprint: string | null
}

function runnerOf($: EngineInterface): GitRunner {
  return async (argv) => {
    const result = await $.process.run(argv)
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr }
  }
}

async function readOrNull($: EngineInterface, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

/** HEAD plus every uncommitted path and its content. Null when git cannot answer. */
async function repoFingerprint($: EngineInterface): Promise<string | null> {
  const run = runnerOf($)
  const head = await currentHead(run)
  const changes = await workingTreeChanges(run)
  if (changes === null) return null
  const entries: Array<[string, string | null]> = [['HEAD', head]]
  for (const change of changes) {
    entries.push([change.path, await readOrNull($, change.path)])
  }
  return fingerprintFiles(entries)
}

async function storedRecords($: EngineInterface): Promise<CheckRecord[]> {
  const value = await $.store.get('records')
  return Array.isArray(value) ? (value as CheckRecord[]) : []
}

function latestByCheck(records: readonly CheckRecord[]): Map<CheckName, CheckRecord> {
  const latest = new Map<CheckName, CheckRecord>()
  for (const record of records) latest.set(record.check, record)
  return latest
}

/** A strength run as stored: its verdict, when it started, and the repository state it measured. */
type StrengthRecord = { verdict: StrengthVerdict; ranAt: number; fingerprint: string | null }

function isStrengthRecord(value: unknown): value is StrengthRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Partial<StrengthRecord>
  return (
    typeof record.verdict === 'object' &&
    record.verdict !== null &&
    typeof record.ranAt === 'number' &&
    (record.fingerprint === null || typeof record.fingerprint === 'string')
  )
}

/** Whether the latest strength run can pass a git gate now. Anything unproven is refused. */
async function strengthNow($: EngineInterface, config: AgenticConfig) {
  const stored: unknown = await $.store.get('strengthRun')
  const run = isStrengthRecord(stored) ? stored : null
  return strengthGate({
    verdict: run?.verdict ?? null,
    ranAt: run?.ranAt ?? null,
    fingerprint: run?.fingerprint ?? null,
    currentFingerprint: await repoFingerprint($),
    nowMs: await $.clock.now(),
    maxAgeMs: config.evidence.maxAgeMinutes * 60_000,
  })
}

async function snapshotOf($: EngineInterface): Promise<Snapshot> {
  const config = (await loadConfig((path) => $.fs.read(path))).value
  const fingerprint = await repoFingerprint($)
  const statuses = evaluateChecks(
    config.evidence.required,
    latestByCheck(await storedRecords($)),
    fingerprint,
    await $.clock.now(),
    config.evidence.maxAgeMinutes * 60_000,
  )
  const configured = Object.values(config.evidence.commands).some(
    (list) => Array.isArray(list) && list.length > 0,
  )
  return { config, configured, statuses, overall: overallVerdict(statuses), fingerprint }
}

async function publish($: EngineInterface, snap: Snapshot): Promise<void> {
  await update($, status, () => ({
    overall: snap.overall,
    fingerprint: snap.fingerprint,
    checks: snap.statuses.map((item) => ({
      check: item.check,
      verdict: item.verdict,
      reason: item.reason,
      ranAt: item.record?.ranAt ?? null,
      score: item.record?.strength?.score ?? null,
      tool: item.record?.strength?.tool ?? null,
    })),
  }))
}

/** Runs each configured argv for one check in order; stops at the first non-zero exit. */
async function runCheck(
  $: EngineInterface,
  config: AgenticConfig,
  check: CheckName,
): Promise<CheckRecord> {
  const commands = config.evidence.commands[check] ?? []
  const startedAt = await $.clock.now()
  const timeoutMs = Math.min(config.evidence.runTimeoutMs, MAX_TIMEOUT_MS)
  let exitCode: number | null = commands.length === 0 ? null : 0
  for (const argv of commands) {
    try {
      const result = await $.process.run(argv, { timeoutMs })
      if (result.exitCode !== 0) {
        exitCode = result.exitCode
        break
      }
    } catch {
      exitCode = null
      break
    }
  }
  const endedAt = await $.clock.now()
  return {
    check,
    argv: commands[0] ?? [],
    exitCode,
    fingerprint: await repoFingerprint($),
    ranAt: endedAt,
    durationMs: endedAt - startedAt,
    source: 'run',
  }
}

/** The manifest files strength detection reads. Absent files read as null. Dotnet projects
 * are detected by their project files, which needs a directory listing the engine does not
 * provide: there the strength command is declared, not detected. */
async function projectFilesOf($: EngineInterface) {
  return {
    packageJson: await readOrNull($, 'package.json'),
    pyproject: await readOrNull($, 'pyproject.toml'),
    requirements: await readOrNull($, 'requirements.txt'),
    gemfile: await readOrNull($, 'Gemfile'),
    goMod: await readOrNull($, 'go.mod'),
    cargoToml: await readOrNull($, 'Cargo.toml'),
    dotnet: null,
  }
}

const bounded = (summary: string) => summary.slice(0, 300)

/**
 * Runs the mutation tool once, under the configured budget, and records the parsed score.
 * A run that exceeds its budget, that cannot launch, or whose output cannot be parsed is
 * `incomplete`: recorded, never skipped, and never a fabricated score.
 */
async function runStrengthCheck(
  $: EngineInterface,
  config: AgenticConfig,
): Promise<CheckRecord> {
  const settings = config.evidence.strength
  const startedAt = await $.clock.now()
  const run = runnerOf($)
  let argv: string[]
  let tool: MutationTool | null
  let scopeNote = ''

  const declared = config.evidence.commands.strength ?? []
  if (declared.length > 0) {
    // Operator-declared argv wins over detection, consistent with every other check.
    argv = declared[0] ?? []
    tool = mutationToolOfArgv(argv)
  } else {
    const detected = detectStrengthCommand(await projectFilesOf($))
    if (detected === null) {
      const endedAt = await $.clock.now()
      return {
        check: 'strength',
        argv: [],
        exitCode: null,
        fingerprint: await repoFingerprint($),
        ranAt: endedAt,
        durationMs: endedAt - startedAt,
        source: 'run',
        strength: {
          tool: null,
          status: 'incomplete',
          score: null,
          counts: null,
          scope: settings.scope,
          threshold: settings.threshold,
          budgetMs: settings.budgetMs,
          durationMs: endedAt - startedAt,
          summary:
            'no mutation tool detected for this stack; declare evidence.commands.strength',
        },
      }
    }
    tool = detected.tool
    argv = [...detected.argv]
  }

  if (settings.scope === 'diff') {
    const changes = await workingTreeChanges(run)
    const mutable = mutableFilesOf((changes ?? []).map((change) => change.path))
    const fileArgs = tool === null ? null : strengthFileArgs(tool, mutable)
    if (mutable.length === 0) {
      // Nothing changed means nothing to certify: a full-suite run would waste the budget
      // and claim a measurement this scope never made.
      const endedAt = await $.clock.now()
      return {
        check: 'strength',
        argv,
        exitCode: null,
        fingerprint: await repoFingerprint($),
        ranAt: endedAt,
        durationMs: endedAt - startedAt,
        source: 'run',
        strength: {
          tool,
          status: 'incomplete',
          score: null,
          counts: null,
          scope: settings.scope,
          threshold: settings.threshold,
          budgetMs: settings.budgetMs,
          durationMs: endedAt - startedAt,
          summary: 'diff scope: no changed source files to mutate',
        },
      }
    }
    if (fileArgs !== null) argv = [...argv, ...fileArgs]
    else scopeNote = 'diff scope: the tool has no file selection, full target set mutated'
  }

  const budgetMs = Math.min(settings.budgetMs, MAX_TIMEOUT_MS)
  let exitCode: number | null
  let stdout: string
  try {
    const result = await $.process.run(argv, { timeoutMs: budgetMs })
    exitCode = result.exitCode
    stdout = result.stdout
  } catch {
    // A budget that kills the run is an incomplete result, never a pass and never silent.
    const endedAt = await $.clock.now()
    const durationMs = endedAt - startedAt
    return {
      check: 'strength',
      argv,
      exitCode: null,
      fingerprint: await repoFingerprint($),
      ranAt: endedAt,
      durationMs,
      source: 'run',
      strength: {
        tool,
        status: 'incomplete',
        score: null,
        counts: null,
        scope: settings.scope,
        threshold: settings.threshold,
        budgetMs: settings.budgetMs,
        durationMs,
        summary: `budget of ${settings.budgetMs} ms exceeded`,
      },
    }
  }
  const endedAt = await $.clock.now()
  const durationMs = endedAt - startedAt

  const parsed = parseStrengthOutput(tool, stdout)
  let strength: StrengthRun
  if (durationMs > settings.budgetMs) {
    strength = {
      tool,
      status: 'incomplete',
      score: null,
      counts: null,
      scope: settings.scope,
      threshold: settings.threshold,
      budgetMs: settings.budgetMs,
      durationMs,
      summary: `budget of ${settings.budgetMs} ms exceeded`,
    }
  } else if (parsed.score === null) {
    strength = {
      tool,
      status: 'incomplete',
      score: null,
      counts: null,
      scope: settings.scope,
      threshold: settings.threshold,
      budgetMs: settings.budgetMs,
      durationMs,
      summary:
        exitCode === null
          ? 'mutation tool did not produce an exit code'
          : `mutation tool exited ${exitCode} without a parsable score`,
    }
  } else {
    const status = resolveStrengthStatus(parsed.score, settings.threshold)
    const summary =
      status === 'incomplete'
        ? 'no measurable mutation score'
        : `mutation score ${parsed.score}% against threshold ${settings.threshold}%` +
          (parsed.counts === null
            ? ''
            : ` (${parsed.counts.mutantsKilled}/${parsed.counts.mutantsGenerated} mutants killed)`)
    strength = {
      tool,
      status,
      score: parsed.score,
      counts: parsed.counts,
      scope: settings.scope,
      threshold: settings.threshold,
      budgetMs: settings.budgetMs,
      durationMs,
      summary: bounded(scopeNote === '' ? summary : `${summary}; ${scopeNote}`),
    }
  }

  return {
    check: 'strength',
    argv,
    exitCode,
    fingerprint: await repoFingerprint($),
    ranAt: endedAt,
    durationMs,
    source: 'run',
    strength,
  }
}

function summaryOf(snap: Snapshot, records: readonly CheckRecord[]): string {
  const lines = snap.statuses.map((item) => `${item.check}: ${item.verdict} (${item.reason})`)
  const trend = strengthTrend(records)
  const trendLine = trend === '' ? [] : [`strength trend: ${trend}`]
  const notice = snap.configured
    ? []
    : ['No evidence commands are configured in .agentic-mods/config.json, so git gates only warn.']
  return [`evidence: ${snap.overall}`, ...lines, ...trendLine, ...notice].join('\n')
}

// Runs `kit verify --strength --json` and records the test-strength verdict. The kit runs the
// mutation tool inside its own budget; this mod only reads what the kit reports. A run that cannot
// be read is UNKNOWN, never a pass.
async function runKitStrength($: EngineInterface): Promise<StrengthVerdict> {
  const config = (await loadConfig((path) => $.fs.read(path))).value
  const timeoutMs = Math.min(config.evidence.runTimeoutMs, MAX_TIMEOUT_MS)
  // Taken before the mutation run starts: the verdict describes the tree as it was then.
  const ranAt = await $.clock.now()
  const fingerprint = await repoFingerprint($)
  let result: StrengthVerdict
  try {
    const run = await $.process.run(['kit', 'verify', '--strength', '--json'], { timeoutMs })
    result = parseStrengthVerdict(run.stdout ?? '')
    if ((run.exitCode ?? 1) === 127) {
      result = { ...STRENGTH_IDLE, reason: 'the Agentic SDLC Kit is not installed; install it to measure test strength' }
    }
  } catch {
    result = { ...STRENGTH_IDLE, reason: 'the strength run could not start; no verdict' }
  }
  await $.store.set('strengthRun', { verdict: result, ranAt, fingerprint })
  await update($, strength, () => result)
  return result
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'evidence',
      description: 'Show or run the verification checks: /evidence [run [check...] | clear]',
    })
    await registerCommand($, {
      name: 'evidence-strength',
      description: 'Run the kit mutation-score strength check and show the verdict (informational)',
    })
    return next(e)
  })

  on('command.run', { command: 'evidence-strength' }, async ($) => {
    const verdict = await runKitStrength($)
    const score = verdict.score === null ? 'no score' : `${verdict.score}%`
    return { text: `test strength: ${verdict.verdict} (${score}). ${verdict.reason}` }
  })

  on('command.run', { command: 'evidence' }, async ($, e) => {
    const [subcommand = 'status', ...rest] = e.args
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0)

    if (subcommand === 'clear') {
      await $.store.set('records', [])
      await publish($, await snapshotOf($))
      return { text: 'Recorded evidence cleared.' }
    }

    if (subcommand === 'run') {
      const requested = rest.filter(isCheckName)
      const before = await snapshotOf($)
      const targets =
        requested.length > 0 ? requested : before.config.evidence.required
      // Strength runs after the test check in the chain: passing first, strength second.
      const ordered = CHECK_ORDER.filter((check) => targets.includes(check))
      let records = await storedRecords($)
      for (const check of ordered) {
        const record =
          check === 'strength'
            ? await runStrengthCheck($, before.config)
            : await runCheck($, before.config, check)
        records = appendCapped(records, record, MAX_RECORDS)
        await $.store.set('records', records)
      }
      const after = await snapshotOf($)
      await publish($, after)
      return { text: summaryOf(after, records) }
    }

    if (subcommand === 'status') {
      const snap = await snapshotOf($)
      await publish($, snap)
      await $.ui.open({ id: PANE, title: 'Evidence' })
      return { text: summaryOf(snap, await storedRecords($)) }
    }

    return { text: `Usage: /evidence [run [${CHECKS.join('|')}...] | clear]` }
  })

  // Gated git actions. The check runs before the command, so a stale result cannot pass.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const actions = analyzeCommand(e.command).gitActions
    if (actions.length === 0) return next(e)
    const snap = await snapshotOf($)
    await publish($, snap)
    // Read once per call: the strength verdict does not depend on which git action is asked for.
    const strengthCheck = snap.config.evidence.strength.required
      ? await strengthNow($, snap.config)
      : null
    for (const action of actions) {
      // Without configured commands no check can ever pass, so enforcing would refuse every commit.
      const mode = snap.configured ? snap.config.evidence.gateMode : 'warn'
      const decision = gateDecision(action, snap.statuses, mode)
      if (decision.decision === 'block') return { deny: describeDecision(decision) }
      if (decision.decision === 'warn') $.ui.toast(describeDecision(decision))
      if (strengthCheck !== null && strengthCheck.verdict !== 'PASS') {
        const label = action === 'pr-create' ? 'pull request' : action
        const strengthDecision = violation(
          mode,
          'evidence-gate',
          `${label} needs a current test strength run: ${strengthCheck.verdict} (${strengthCheck.reason})`,
          'Run /evidence-strength to measure it, then retry.',
        )
        if (strengthDecision.decision === 'block') return { deny: describeDecision(strengthDecision) }
        if (strengthDecision.decision === 'warn') $.ui.toast(describeDecision(strengthDecision))
      }
    }
    return next(e)
  }).catch((_$, e, next) =>
    next.called
      ? next(e)
      : { deny: 'evidence-gate failed closed: the gated action was not checked.' },
  )

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, status)
    if (current.checks.length === 0) return next(e)
    const kit = $.ui.resolve(e)
    return band(
      kit,
      'evidence',
      current.checks.map((item) => {
        const look = verdictLook(item.verdict)
        const label =
          item.check === 'strength' && item.score !== null && item.score !== undefined
            ? `${item.check} ${item.score}%`
            : item.check
        return { text: `${look.glyph} ${label}`, tone: look.tone }
      }),
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const { Box, Text } = kit
    const current = await read($, status)
    if (current.checks.length === 0) {
      return empty(kit, 'No checks configured or run yet.', '/evidence run')
    }
    return (
      <Box flexDirection="column">
        {header(kit, {
          title: 'Evidence',
          meta: `${current.checks.length} check(s)`,
          badge: chip(kit, current.overall, verdictLook(current.overall)),
        })}
        {current.checks.map((item) =>
          card(kit, {
            key: item.check,
            title:
              item.check === 'strength' && item.score !== null && item.score !== undefined
                ? `${item.check}  ${item.verdict}  ${item.score}%`
                : `${item.check}  ${item.verdict}`,
            look: verdictLook(item.verdict),
            lines: [item.reason],
          }),
        )}
        <Text dimColor>Commit, push and PR are gated on these checks.</Text>
      </Box>
    )
  })
}
