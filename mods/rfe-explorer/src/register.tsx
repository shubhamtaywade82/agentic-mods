// The RFE explorer pane. Its live view follows the Rails file Claude reads or edits and shows what the
// Agentic SDLC Kit answers for it (`kit code changed_impact`): symbols, callers, data dependencies and
// tests, with the age of the answer. Its saved view shows the impact snapshot the kit keeps under
// .ai-kit/runs when a feature is verified. `/rfe search <query>` runs `kit code search`. All of it is
// read-only: no model call, no MCP client, no analysis of its own, and nothing is sent into the
// conversation. The pane opens itself once, at the first Rails file Claude touches, and once per new
// snapshot. It never takes focus, and a pane the person closed stays closed until the next snapshot.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'
import {
  aside,
  RFE_RUNS_DIR,
  RFE_SNAPSHOT_FILE,
  editedAfterSnapshot,
  isFollowing,
  isRfeToolCall,
  kitStateRootArgv,
  parseKitStateRoot,
  runsDirFor,
  newestSnapshot,
  parseImpactSnapshot,
  parseRfeMode,
  profileEnablesRfe,
  registerCommand,
  snapshotFreshness,
  type ImpactSnapshot,
  type RfeMode,
} from '@agentic-mods/core'
import { chip, empty, header, mark, verdictLook, type Kit } from '../../../packages/core/src/ui'
import type { RfeExplorerState } from '../types'
import {
  PANE,
  UNCHECKED,
  follow,
  isRailsApp,
  localSetup,
  lookForQuick,
  noteToolCall,
  now,
  putSetup,
  recheckSetup,
  settleTurn,
  setup,
  startClock,
  startFollowing,
  suspectTree,
} from './follow'
import { followLine, renderFollow } from './follow-view'
import { IDLE_LIVE, liveView, renderLive, runLiveSearch } from './live'

const GIT_TIMEOUT_MS = 10_000
const MAX_RUNS_READ = 20
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const STATE_ROOT_TIMEOUT_MS = 10_000

const IDLE: RfeExplorerState = {
  status: 'idle',
  runId: null,
  impact: null,
  freshness: null,
  reason: null,
  loadedAt: null,
}

const view = atom({ plugin: 'rfe-explorer', key: 'view' } as const, IDLE, { shape: 'rfe-view-1' })
// `live` follows the file Claude is on; `saved` is the snapshot of the last verify.
const shown = atom({ plugin: 'rfe-explorer', key: 'shown' } as const, 'live' as 'live' | 'saved')
const hasOpened = atom({ plugin: 'rfe-explorer', key: 'hasOpened' } as const, false as boolean)

async function currentMode($: EngineInterface): Promise<RfeMode> {
  return parseRfeMode(String((await $.store.get('mode')) ?? '')) ?? 'auto'
}

let inFlight: Promise<RfeExplorerState> | null = null
let openedFor = ''
let isOpening = false

async function readText($: EngineInterface, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

/**
 * Asks the kit where its state lives, so the pane reads the same place the kit writes, including a relocated store.
 * A kit that is missing or too old to know the command answers nothing usable. The pane then reads the
 * repository-local path, and it says so.
 */
async function runsRoot($: EngineInterface): Promise<{ dir: string; notice: string | null }> {
  try {
    const res = await $.process.run(kitStateRootArgv(), { timeoutMs: STATE_ROOT_TIMEOUT_MS })
    const answer = parseKitStateRoot(res.exitCode, res.stdout ?? '')
    if (answer.ok) return { dir: runsDirFor(answer.value), notice: null }
  } catch {
    // No kit on PATH, or the call failed: the repository-local path below is the fallback.
  }
  return {
    dir: RFE_RUNS_DIR,
    notice: 'kit state-root unavailable; reading the repository-local .ai-kit/runs',
  }
}

async function runNames($: EngineInterface, dir: string): Promise<string[]> {
  try {
    const entries = await $.fs.list(dir)
    return entries
      .filter((entry) => entry.kind === 'dir' && RUN_ID.test(entry.name))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, MAX_RUNS_READ)
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

type Run = { runId: string; snapshot: ImpactSnapshot }

async function loadRuns(
  $: EngineInterface,
  dir: string,
): Promise<{ runs: Run[]; refused: string[] }> {
  const runs: Run[] = []
  const refused: string[] = []
  for (const runId of await runNames($, dir)) {
    const body = await readText($, `${dir}/${runId}/${RFE_SNAPSHOT_FILE}`)
    if (body === null) continue
    const parsed = parseImpactSnapshot(body)
    if (parsed.ok) runs.push({ runId, snapshot: parsed.value })
    else refused.push(`${runId}: ${parsed.error}`)
  }
  return { runs, refused }
}

async function headCommit($: EngineInterface): Promise<string | null> {
  const res = await $.process.run(['git', 'rev-parse', 'HEAD'], { timeoutMs: GIT_TIMEOUT_MS })
  const out = (res.stdout ?? '').trim()
  return res.exitCode === 0 && /^[0-9a-f]{7,64}$/.test(out) ? out : null
}

async function modifiedTimes(
  $: EngineInterface,
  files: readonly string[],
): Promise<Record<string, number>> {
  const times: Record<string, number> = {}
  for (const file of files) {
    try {
      times[file] = (await $.fs.stat(file)).mtimeMs
    } catch {
      // A deleted file has no time to compare; the commit check still covers it.
    }
  }
  return times
}

async function buildView($: EngineInterface): Promise<RfeExplorerState> {
  const loadedAt = new Date(await $.clock.now()).toISOString()
  const profile = await readText($, '.ai-kit/project.yml')
  if (profile === null || !profileEnablesRfe(profile))
    return { ...IDLE, status: 'disabled', loadedAt }
  const root = await runsRoot($)
  const { runs, refused } = await loadRuns($, root.dir)
  const newest = newestSnapshot(runs)
  if (newest === null) {
    if (refused.length > 0)
      return { ...IDLE, status: 'unavailable', reason: refused.join('; '), loadedAt }
    return { ...IDLE, status: 'empty', reason: root.notice, loadedAt }
  }
  const times = await modifiedTimes($, newest.snapshot.changedFiles)
  const freshness = snapshotFreshness(newest.snapshot, {
    commit: await headCommit($),
    editedSince: editedAfterSnapshot(newest.snapshot, times),
  })
  // A fallback is said in the pane, next to the freshness it qualifies, not only in the logs.
  const shown =
    root.notice === null
      ? freshness
      : { ...freshness, reason: `${freshness.reason}; ${root.notice}` }
  return {
    status: 'ready',
    runId: newest.runId,
    impact: newest.snapshot,
    freshness: shown,
    reason: null,
    loadedAt,
  }
}

async function refresh($: EngineInterface): Promise<RfeExplorerState> {
  if (inFlight !== null) return inFlight
  inFlight = (async () => {
    try {
      const next = await buildView($)
      await update($, view, () => next)
      return next
    } catch (cause) {
      const failed: RfeExplorerState = {
        ...IDLE,
        status: 'unavailable',
        reason: cause instanceof Error ? cause.message : String(cause),
      }
      await update($, view, () => failed)
      return failed
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

async function openPane($: EngineInterface): Promise<void> {
  const opened = await $.ui.open({ id: PANE, title: 'RFE impact' })
  if (!opened.isPlaced) $.ui.toast('RFE impact is ready: run /rfe to open it.')
}

function summaryLine(state: RfeExplorerState): string {
  if (state.status === 'disabled') {
    return 'RFE is not enabled for this project. Next: kit codeintel setup'
  }
  if (state.status === 'empty') return 'No impact snapshot yet: run `kit feature <ID> verify`.'
  if (state.impact === null || state.freshness === null) {
    return `RFE impact unavailable: ${state.reason ?? 'unknown reason'}`
  }
  const i = state.impact
  const callers = i.invocationCallers.direct.length + i.invocationCallers.transitive.length
  return `${state.runId}: ${i.matchedSymbols.length} symbol(s), ${callers} caller(s), ${i.relatedTests.length} test(s); ${state.freshness.state} (${state.freshness.reason})`
}

function freshnessChip(kit: Kit, state: RfeExplorerState) {
  const word = state.freshness?.state ?? 'unknown'
  const verdict = word === 'current' ? 'PASS' : word === 'unknown' ? 'UNKNOWN' : 'STALE'
  return chip(kit, word, verdictLook(verdict))
}

function section(kit: Kit, title: string, rows: readonly string[]) {
  const { Box, Text } = kit
  if (rows.length === 0) return null
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text weight="bold">
        {title} ({rows.length})
      </Text>
      {rows.map((row) => (
        <Text dimColor wrap="truncate-end">
          {row}
        </Text>
      ))}
    </Box>
  )
}

function symbolRow(s: { label: string; kind: string; file?: string }): string {
  return `${s.label}  ${s.file ?? s.kind}`
}

function renderImpact(kit: Kit, state: RfeExplorerState, impact: ImpactSnapshot) {
  const { Box, Text } = kit
  const { direct, transitive } = impact.invocationCallers
  const callerRow = (c: { label: string; confidence: string }) => `${c.label}  [${c.confidence}]`
  const dataRow = (d: { label: string; relation: string; confidence: string }) =>
    `${d.label}  ${d.relation} [${d.confidence}]`
  return (
    <Box flexDirection="column">
      {header(kit, {
        title: 'RFE impact, saved at verify',
        meta: `${state.runId ?? ''} · ${impact.provenance.revision}`,
        badge: freshnessChip(kit, state),
      })}
      <Text dimColor wrap="truncate-end">
        {state.freshness?.reason ?? ''}
      </Text>
      {section(kit, 'Changed files', impact.changedFiles)}
      {section(kit, 'Affected symbols', impact.matchedSymbols.map(symbolRow))}
      {section(kit, 'Direct callers', direct.map(callerRow))}
      {section(kit, 'Transitive callers', transitive.map(callerRow))}
      {section(kit, 'Data dependencies', impact.dataDependencies.map(dataRow))}
      {section(kit, 'Related tests', impact.relatedTests.map(symbolRow))}
      {section(kit, 'Unverified risks', impact.unverifiedRisks)}
      {impact.omitted > 0 ? <Text dimColor>+{impact.omitted} more row(s) not shown</Text> : null}
      <Box marginTop={1}>
        <Text dimColor wrap="wrap">
          Static analysis: [inferred] links are not runtime facts. Read the source before relying on
          one.
        </Text>
      </Box>
    </Box>
  )
}

const IDLE_TEXT = ['Looking for an impact snapshot.', '/rfe saved'] as const

const EMPTY_TEXT: Record<string, readonly [string, string]> = {
  disabled: ['RFE is not enabled for this project.', 'kit codeintel setup'],
  empty: ['No impact snapshot has been saved yet.', 'kit feature <ID> verify'],
}

function renderEmpty(kit: Kit, state: RfeExplorerState) {
  const { Box } = kit
  const [text, hint] =
    state.status === 'unavailable'
      ? [`No readable snapshot: ${state.reason ?? 'unknown reason'}`, '/rfe saved to retry']
      : (EMPTY_TEXT[state.status] ?? IDLE_TEXT)
  return (
    <Box flexDirection="column">
      {header(kit, { title: 'RFE impact', badge: chip(kit, state.status, verdictLook('UNKNOWN')) })}
      {empty(kit, text, hint)}
      {state.status === 'unavailable'
        ? mark(kit, 'a snapshot is never shown unparsed', verdictLook('WARN'))
        : null}
    </Box>
  )
}

/** Runs the pane's own work beside an event. A failure goes to the debug log, never to the event. */
function beside($: EngineInterface, work: () => unknown): Promise<unknown> {
  return aside(work, (text) => $.ui.log(text, { to: 'debug' }))
}

/** Opens the pane once per session, never taking focus. One the person closed stays closed. */
async function openByItself($: EngineInterface): Promise<void> {
  if (isOpening || (await read($, hasOpened)) || (await currentMode($)) !== 'auto') return
  if (isOpening) return
  isOpening = true
  try {
    await update($, hasOpened, () => true)
    await openPane($)
  } finally {
    isOpening = false
  }
}

/** A tool call is over: follow the file it touched. Never awaited by the call. */
async function afterToolCall($: EngineInterface, tool: string, call: object): Promise<void> {
  if ((await currentMode($)) === 'off') return
  const isTouched = await noteToolCall($, tool, call)
  if (isTouched) await update($, shown, () => 'live')
  if (isTouched || isRfeToolCall(tool)) await openByItself($)
  if (isTouched) startClock($)
}

/** A new saved snapshot opens the pane once; the live view keeps the pane once it has a file. */
async function afterTurnStart($: EngineInterface): Promise<void> {
  const mode = await currentMode($)
  if (mode === 'off') return
  if ((await read($, follow)).files.length > 0) {
    suspectTree($)
    await recheckSetup($)
  }
  const state = await refresh($)
  const key = `${state.runId}@${state.impact?.provenance.generatedAt}`
  if (mode !== 'auto' || state.status !== 'ready' || key === openedFor) return
  openedFor = key
  if ((await read($, follow)).files.length === 0) await update($, shown, () => 'saved')
  await update($, hasOpened, () => true)
  await openPane($)
}

/** `/rfe`: the live view, and in the chat what it shows or the one step it waits for. */
async function openLive($: EngineInterface): Promise<string> {
  await update($, liveView, () => IDLE_LIVE)
  await update($, shown, () => 'live')
  await update($, hasOpened, () => true)
  if (!(await isRailsApp($, true)))
    return 'RFE follows Rails apps, and this folder has no config/routes.rb.'
  const problem = await localSetup($)
  if (problem === null) await update($, setup, () => UNCHECKED)
  else await putSetup($, problem)
  await lookForQuick($)
  await $.ui.open({ id: PANE, title: 'RFE impact' })
  startClock($)
  const live =
    problem === null
      ? followLine(await read($, follow))
      : `${problem.text}${problem.step === null ? '' : ` Next: ${problem.step}`}`
  const saved = await refresh($)
  const isWorthSaying = saved.status === 'ready' || saved.status === 'unavailable'
  return isWorthSaying ? `${live}\nSaved at verify: ${summaryLine(saved)}` : live
}

const USAGE = 'Usage: /rfe [saved|search <query>|auto|manual|off]'

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'rfe',
      description: 'Live Rails impact of the file Claude is on: callers, data and tests',
      argumentHint: '[saved|search <query>|auto|manual|off]',
      immediate: true,
    })
    void beside($, () => refresh($))
    await beside($, () => startFollowing($, e.cwd))
    return next(e)
  })

  // Everything below runs in the background: neither a turn nor a tool call waits for it.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) void beside($, () => afterTurnStart($))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) void beside($, () => settleTurn($))
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined && result.isError !== true)
      void beside($, () => afterToolCall($, e.tool, e))
    return result
  })

  on('command.run', { command: 'rfe' }, async ($, e) => {
    const args = e.args.trim()
    if (/^search(\s|$)/.test(args)) {
      const text = await runLiveSearch($, args.slice('search'.length))
      await $.ui.open({ id: PANE, title: 'RFE impact' })
      return { text }
    }
    if (args === 'saved') {
      await update($, liveView, () => IDLE_LIVE)
      await update($, shown, () => 'saved')
      const state = await refresh($)
      await $.ui.open({ id: PANE, title: 'RFE impact' })
      return { text: summaryLine(state) }
    }
    if (args !== '') {
      const mode = parseRfeMode(args)
      if (mode === null) return { text: USAGE }
      await $.store.set('mode', mode)
      return { text: `RFE pane mode: ${mode}` }
    }
    return { text: await openLive($) }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const live = await read($, liveView)
    if (live.outcome !== null) return renderLive(kit, live)
    if ((await read($, shown)) === 'saved') {
      const state = await read($, view)
      return state.status === 'ready' && state.impact !== null
        ? renderImpact(kit, state, state.impact)
        : renderEmpty(kit, state)
    }
    const state = await read($, follow)
    await read($, now) // the clock writes it each second, which draws the pane again
    // Bringing the pane back into view goes on with a question that is still owed.
    if (isFollowing(state)) startClock($)
    return renderFollow(kit, {
      follow: state,
      setup: await read($, setup),
      at: await $.clock.now(),
      rows: e.props.scroll?.bodyRows,
      columns: e.props.bodyColumns,
    })
  })
}
