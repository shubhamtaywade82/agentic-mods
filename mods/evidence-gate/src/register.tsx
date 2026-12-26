import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import {
  type AgenticConfig,
  type AliasLookup,
  analyzeGitLine,
  appendCapped,
  CHECKS,
  type CheckName,
  type CheckRecord,
  currentHead,
  describeDecision,
  evaluateEvidenceChecks,
  evaluateStrengthFreshness,
  overallEvidenceVerdict,
  parseStrengthVerdict,
  type GitRunner,
  fingerprintFiles,
  ghAliasValue,
  type GitActions,
  resolveGitActions,
  GATE_MODE,
  gateDecision,
  isCheckName,
  loadConfig,
  type Verdict,
  violation,
  workingTreeChanges,
  registerCommand,
} from '@agentic-mods/core'
import type { EvidenceStatus, StrengthVerdict } from '../types'
import { band, card, chip, empty, header, verdictLook } from '../../../packages/core/src/ui'

const PANE = 'evidence-gate'
const MAX_RECORDS = 50
const MAX_TIMEOUT_MS = 600_000
const HASH_BATCH = 200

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
  statuses: ReturnType<typeof evaluateEvidenceChecks>
  overall: Verdict
  fingerprint: string | null
}

function runnerOf($: EngineInterface): GitRunner {
  return async (argv) => {
    const result = await $.process.run(argv)
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr }
  }
}

/** Reads an alias the way git and gh would expand it. Throws when that cannot be told. */
function aliasLookup($: EngineInterface): AliasLookup {
  return async (tool, name, directories) => {
    const run = runnerOf($)
    if (tool === 'gh') {
      const listed = await run(['gh', 'alias', 'list'])
      if (listed.exitCode === 0) return ghAliasValue(listed.stdout, name)
      if (/no aliases/i.test(listed.stderr ?? '')) return null
      throw new Error('gh could not list its aliases')
    }
    const entered = directories.flatMap((directory) => ['-C', directory])
    const result = await run(['git', ...entered, 'config', '--get', `alias.${name}`])
    // Exit code 1 is git's answer for a name that is not set.
    if (result.exitCode === 1) return null
    if (result.exitCode !== 0) throw new Error('git could not report the alias')
    return result.stdout.replace(/\r?\n$/, '') || null
  }
}

/** The work tree git would act on after entering `directories`. Null when git cannot answer. */
async function repoRoot(
  $: EngineInterface,
  directories: readonly string[] = [],
): Promise<string | null> {
  const entered = directories.flatMap((directory) => ['-C', directory])
  const result = await runnerOf($)(['git', ...entered, 'rev-parse', '--show-toplevel'])
  const root = result.stdout.replace(/\r?\n$/, '')
  return result.exitCode === 0 && root.length > 0 ? root : null
}

async function kindOf($: EngineInterface, path: string): Promise<string | null> {
  try {
    return (await $.fs.stat(path)).kind
  } catch {
    return null
  }
}

/** The id git gives each file's content. Null unless git answers for every path. */
async function contentIds(
  $: EngineInterface,
  root: string,
  paths: readonly string[],
): Promise<string[] | null> {
  const ids: string[] = []
  for (let start = 0; start < paths.length; start += HASH_BATCH) {
    const batch = paths.slice(start, start + HASH_BATCH)
    const result = await runnerOf($)(['git', '-C', root, 'hash-object', '--', ...batch])
    const lines = result.stdout.split('\n').filter((line) => line.length > 0)
    if (result.exitCode !== 0 || lines.length !== batch.length) return null
    ids.push(...lines)
  }
  return ids
}

/**
 * HEAD plus every uncommitted path and its content. Null when git cannot answer or a changed file
 * cannot be read: an unread file must never look like a deleted one. Status paths are relative to
 * the work tree's root, not to the session's directory.
 */
async function repoFingerprint($: EngineInterface): Promise<string | null> {
  const run = runnerOf($)
  const root = await repoRoot($)
  const head = await currentHead(run)
  const changes = await workingTreeChanges(run)
  if (root === null || changes === null) return null
  const entries: Array<[string, string | null]> = [['HEAD', head]]
  const files: string[] = []
  for (const change of changes) {
    const kind = await kindOf($, `${root}/${change.path}`)
    if (kind === 'dir') entries.push([change.path, '<dir>'])
    else if (kind === null && (change.index === 'D' || change.worktree === 'D')) {
      entries.push([change.path, null])
    } else files.push(change.path)
  }
  const ids = await contentIds($, root, files)
  if (ids === null) return null
  files.forEach((path, index) => entries.push([path, ids[index] ?? null]))
  return fingerprintFiles(entries)
}

async function storedRecords($: EngineInterface): Promise<CheckRecord[]> {
  const value = await $.store.get('records')
  return Array.isArray(value) ? (value as CheckRecord[]) : []
}

function latestByCheck(records: readonly CheckRecord[]): Map<CheckName, CheckRecord> {
  const latest = new Map<CheckName, CheckRecord>()
  for (const record of records) latest.set(record.check as CheckName, record)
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
  return evaluateStrengthFreshness({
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
  const statuses = evaluateEvidenceChecks({
    required: config.evidence.required,
    latest: latestByCheck(await storedRecords($)),
    currentFingerprint: fingerprint,
    nowMs: await $.clock.now(),
    maxAgeMs: config.evidence.maxAgeMinutes * 60_000,
  })
  const configured = Object.values(config.evidence.commands).some(
    (list) => Array.isArray(list) && list.length > 0,
  )
  return { config, configured, statuses, overall: overallEvidenceVerdict(statuses), fingerprint }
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
  // Evidence covers one tree. If it differs afterwards, the run measured neither state.
  const before = await repoFingerprint($)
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
  const after = await repoFingerprint($)
  return {
    check,
    argv: commands[0] ?? [],
    exitCode,
    fingerprint: before === after ? after : null,
    ranAt: endedAt,
    durationMs: endedAt - startedAt,
    source: 'run',
  }
}

function summaryOf(snap: Snapshot): string {
  const lines = snap.statuses.map((item) => `${item.check}: ${item.verdict} (${item.reason})`)
  const notice: string[] = []
  if (!snap.configured) {
    notice.push(
      'No evidence commands are configured in .agentic-mods/config.json, so git gates refuse.',
    )
  }
  const requested = snap.config.evidence.gateMode
  if (requested !== GATE_MODE) {
    notice.push(`gateMode "${requested}" is ignored: a repository cannot loosen the evidence gate.`)
  }
  return [`evidence: ${snap.overall}`, ...lines, ...notice].join('\n')
}

// Runs `kit verify --strength --json` and records the test-strength verdict. The kit runs the
// mutation tool inside its own budget; this mod only reads what the kit reports. A run that cannot
// be read is UNKNOWN, never a pass.
async function runStrength($: EngineInterface): Promise<StrengthVerdict> {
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
      result = {
        ...STRENGTH_IDLE,
        reason: 'the Agentic SDLC Kit is not installed; install it to measure test strength',
      }
    }
  } catch {
    result = { ...STRENGTH_IDLE, reason: 'the strength run could not start; no verdict' }
  }
  await $.store.set('strengthRun', { verdict: result, ranAt, fingerprint })
  await update($, strength, () => result)
  return result
}

type Finding = { check: string; verdict: Verdict; reason: string }

/** Why the recorded evidence cannot cover this command line. The gate mode decides what follows. */
async function lineFindings(
  $: EngineInterface,
  command: string,
  found: GitActions,
): Promise<Finding[]> {
  const line = analyzeGitLine(command)
  const aliased = found.indirect ? 'the git action runs through an alias or another command' : null
  let problem = found.unreadable[0] ?? aliased ?? line.problem
  if (problem === null && line.directories.length > 0) {
    const root = await repoRoot($)
    for (const directories of line.directories) {
      if (root === null || (await repoRoot($, directories)) !== root) {
        problem = 'the git action targets another repository'
      }
    }
  }
  if (problem === null) return []
  return [
    { check: 'line', verdict: 'UNKNOWN', reason: `${problem}; run the git command on its own` },
  ]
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
    const verdict = await runStrength($)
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
      const targets = requested.length > 0 ? requested : before.config.evidence.required
      let records = await storedRecords($)
      for (const check of targets) {
        const record = await runCheck($, before.config, check)
        records = appendCapped(records, record, MAX_RECORDS)
        await $.store.set('records', records)
      }
      const after = await snapshotOf($)
      await publish($, after)
      return { text: summaryOf(after) }
    }

    if (subcommand === 'status') {
      const snap = await snapshotOf($)
      await publish($, snap)
      await $.ui.open({ id: PANE, title: 'Evidence' })
      return { text: summaryOf(snap) }
    }

    return { text: `Usage: /evidence [run [${CHECKS.join('|')}...] | clear]` }
  })

  // Gated git actions. The check runs before the command, so a stale result cannot pass.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const found = await resolveGitActions(e.command, aliasLookup($))
    if (found.actions.length === 0 && found.unreadable.length === 0) return next(e)
    // A line that cannot be read may do anything, so it is judged as a push.
    const actions = found.actions.length > 0 ? found.actions : (['push'] as const)
    const snap = await snapshotOf($)
    await publish($, snap)
    // Read once per call: the strength verdict does not depend on which git action is asked for.
    const strengthCheck = snap.config.evidence.strength.required
      ? await strengthNow($, snap.config)
      : null
    const findings = await lineFindings($, e.command, found)
    // An empty list of checks verifies nothing, unless the strength gate is what stands guard.
    if (snap.statuses.length === 0 && strengthCheck === null) {
      findings.push({
        check: 'required',
        verdict: 'UNKNOWN',
        reason: 'no checks are required, so nothing was verified',
      })
    }
    // No check can pass without commands. A missing setting refuses; it does not loosen the gate.
    if (!snap.configured && snap.statuses.length > 0) {
      findings.push({
        check: 'config',
        verdict: 'UNKNOWN',
        reason: 'no evidence commands are declared in .agentic-mods/config.json',
      })
    }
    const statuses = [...snap.statuses, ...findings]
    for (const action of actions) {
      const decision = gateDecision(action, statuses, GATE_MODE)
      if (decision.decision !== 'allow') return { deny: describeDecision(decision) }
      if (strengthCheck !== null && strengthCheck.verdict !== 'PASS') {
        const label = action === 'pr-create' ? 'pull request' : action
        const strengthDecision = violation(
          GATE_MODE,
          'evidence-gate',
          `${label} needs a current test strength run: ${strengthCheck.verdict} (${strengthCheck.reason})`,
          'Run /evidence-strength to measure it, then retry.',
        )
        if (strengthDecision.decision !== 'allow')
          return { deny: describeDecision(strengthDecision) }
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
        return { text: `${look.glyph} ${item.check}`, tone: look.tone }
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
            title: `${item.check}  ${item.verdict}`,
            look: verdictLook(item.verdict),
            lines: [item.reason],
          }),
        )}
        <Text dimColor>Commit, push and PR are gated on these checks.</Text>
      </Box>
    )
  })
}
