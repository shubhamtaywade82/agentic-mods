// The live side of the pane: it notes the Rails files Claude touches, asks the kit about the current
// one in the background, and records whether the answer still describes the working tree. After an edit
// it asks the quick question, and once the turn ends the full one. No tool call and no turn waits for any of it. The clock runs only while an answer is owed and the pane is
// on screen, so a closed pane costs nothing.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import {
  EMPTY_FOLLOW,
  KIT_LIVE_MIN_VERSION,
  answerFrom,
  changedSources,
  checkKitVersion,
  dueQuestion,
  errorMessage,
  followQuery,
  followedPath,
  isFollowing,
  kitCodeChangedImpactArgv,
  kitCodeHealthArgv,
  kitVersionArgv,
  liveClock,
  markAsking,
  markCompleting,
  markOlder,
  nextSetupStep,
  parseKitCodeHealth,
  parseKitCodeImpact,
  parseKitCodeQuickImpact,
  quickAnswerFrom,
  sameTree,
  settleAnswer,
  settleFull,
  setupFromReason,
  touchFollowed,
  treeOf,
  unseenByProvider,
  type FollowAnswer,
  type FollowProblem,
  type FollowState,
  type ImpactOutcome,
  type Question,
  type Seen,
  type WorkTree,
} from '@agentic-mods/core'
import type { RfeSetup } from '../types'

export const PANE = 'rfe-explorer'
const TICK_MS = 1000
const GIT_TIMEOUT_MS = 10_000
const VERSION_TIMEOUT_MS = 10_000
const HEALTH_TIMEOUT_MS = 30_000
/** The kit's own limit for one provider call; a very large app needs about 30 seconds. */
const IMPACT_TIMEOUT_MS = 120_000
const MAX_STATS = 200
const ROUTES = 'config/routes.rb'
const PROFILE = '.ai-kit/project.yml'

const WRITES = new Set(['Edit', 'Write', 'MultiEdit'])
/** Tools that cannot change a file, so nothing has to be compared after them. */
const READERS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite'])

export const UNCHECKED: RfeSetup = { state: 'unchecked', problem: null }

export const follow = atom({ plugin: 'rfe-explorer', key: 'follow' } as const, EMPTY_FOLLOW, {
  shape: 'rfe-follow-2',
})
export const setup = atom({ plugin: 'rfe-explorer', key: 'setup' } as const, UNCHECKED, {
  shape: 'rfe-setup-1',
})
/** Written by the clock each second, which draws the pane again. */
export const now = atom({ plugin: 'rfe-explorer', key: 'now' } as const, 0)

export async function putSetup($: EngineInterface, problem: FollowProblem | null): Promise<void> {
  const next: RfeSetup =
    problem === null ? { state: 'ok', problem: null } : { state: 'blocked', problem }
  await update($, setup, () => next)
}

const clock = liveClock()
let cwd = ''
let isRails: boolean | null = null
/** Something may have changed files since the last comparison. */
let isTreeSuspect = false
let baseTree: WorkTree | null = null
let lastSeen: Seen | null = null
let isAsking = false
let isCompleting = false

async function exists($: EngineInterface, path: string): Promise<boolean> {
  try {
    await $.fs.stat(path)
    return true
  } catch {
    return false
  }
}

/** The test Rails Flow Explorer itself applies: a Rails app has config/routes.rb. */
export async function isRailsApp($: EngineInterface, isFresh = false): Promise<boolean> {
  if (isRails === null || isFresh) isRails = await exists($, ROUTES)
  return isRails
}

async function readTree($: EngineInterface): Promise<WorkTree | null> {
  try {
    const [head, status] = await Promise.all([
      $.process.run(['git', 'rev-parse', 'HEAD'], { timeoutMs: GIT_TIMEOUT_MS }),
      $.process.run(['git', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], {
        timeoutMs: GIT_TIMEOUT_MS,
      }),
    ])
    if (head.exitCode !== 0 || status.exitCode !== 0) return null
    const times: Record<string, number> = {}
    for (const { path } of changedSources(status.stdout).slice(0, MAX_STATS)) {
      try {
        times[path] = (await $.fs.stat(path)).mtimeMs
      } catch {
        // A deleted file has no time; its status code already says it is gone.
      }
    }
    return treeOf(head.stdout, status.stdout, times)
  } catch {
    return null
  }
}

/** Marks every answer older when the tree is not the one they were built from. */
async function compareTree($: EngineInterface): Promise<void> {
  const tree = await readTree($)
  if (tree === null) return
  const isChanged = !sameTree(baseTree, tree)
  baseTree = tree
  if (!isChanged) return
  const at = await $.clock.now()
  await update($, follow, (state) => markOlder(state, at))
}

/** What can be told without starting the provider: the kit's version and the project's profile. */
export async function localSetup($: EngineInterface): Promise<FollowProblem | null> {
  const version = await $.process
    .run(kitVersionArgv(), { timeoutMs: VERSION_TIMEOUT_MS })
    .catch(() => ({ exitCode: 127, stdout: '' }))
  const kit = checkKitVersion(
    version.exitCode,
    version.stdout,
    KIT_LIVE_MIN_VERSION,
    'the live pane',
  )
  const profile = await $.fs.read(PROFILE).then(String, () => null)
  return nextSetupStep({ kit, profile })
}

async function fullSetup($: EngineInterface): Promise<FollowProblem | null> {
  const local = await localSetup($)
  if (local !== null) return local
  const res = await $.process.run(kitCodeHealthArgv('.'), { timeoutMs: HEALTH_TIMEOUT_MS })
  const health = parseKitCodeHealth(res.exitCode, res.stdout, res.stderr)
  return health.status === 'ok' ? null : setupFromReason(health.message)
}

type Failure = Exclude<ImpactOutcome, { status: 'ok' }>
type Asked = { status: 'ok'; answer: FollowAnswer } | Failure
type Trees = { before: WorkTree | null; after: WorkTree | null }

async function askFull($: EngineInterface, path: string, query: string): Promise<Asked> {
  const argv = kitCodeChangedImpactArgv(path, query, '.')
  const res = await $.process.run(argv, { timeoutMs: IMPACT_TIMEOUT_MS })
  const outcome = parseKitCodeImpact(res.exitCode, res.stdout, res.stderr)
  return outcome.status === 'ok' ? { status: 'ok', answer: answerFrom(outcome.impact) } : outcome
}

/** The quick question, unless the kit or its provider turned out not to have it: then the full one. */
async function askCurrent($: EngineInterface, path: string, query: string): Promise<Asked> {
  if ((await read($, follow)).quick === 'no') return askFull($, path, query)
  const argv = kitCodeChangedImpactArgv(path, query, '.', true)
  const res = await $.process.run(argv, { timeoutMs: IMPACT_TIMEOUT_MS })
  const outcome = parseKitCodeQuickImpact(res.exitCode, res.stdout, res.stderr)
  const isQuick = outcome.status === 'ok' && !outcome.isFull
  if (isQuick) await update($, follow, (state) => ({ ...state, quick: 'yes' as const }))
  if (isQuick) return { status: 'ok', answer: quickAnswerFrom(outcome.impact) }
  if (outcome.status !== 'ok' && outcome.status !== 'no-quick') return outcome
  await update($, follow, (state) => ({ ...state, quick: 'no' as const }))
  return outcome.status === 'ok'
    ? { status: 'ok', answer: answerFrom(outcome.impact) }
    : askFull($, path, query)
}

/** The kit cannot be asked at all until the person does one thing; the question stays owed. */
async function block($: EngineInterface, problem: FollowProblem): Promise<void> {
  await putSetup($, problem)
  await update($, follow, (state) => ({ ...state, asking: null }))
}

/** Whether the app changed while the provider read it, and whether the provider missed a change. */
function ageOfAnswer(answer: FollowAnswer, trees: Trees): { isMoved: boolean; isUnseen: boolean } {
  const seen: Seen = { tree: trees.after, revision: answer.revision }
  const isUnseen = unseenByProvider(lastSeen, seen)
  lastSeen = seen
  // Without git there is no tree to compare, and the view says the age is unknown.
  const isMoved =
    trees.before !== null && trees.after !== null && !sameTree(trees.before, trees.after)
  return { isMoved, isUnseen }
}

async function record(
  $: EngineInterface,
  path: string,
  outcome: Asked,
  asked: Trees & { since: number },
): Promise<void> {
  if (outcome.status === 'disabled' || outcome.status === 'unavailable')
    return block($, setupFromReason(outcome.message))
  const at = await $.clock.now()
  const took = at - asked.since
  if (outcome.status !== 'ok') {
    const problem = { text: outcome.message, step: 'kit codeintel doctor' }
    await update($, follow, (state) => settleAnswer(state, path, { problem, at, took }))
    return
  }
  const { answer } = outcome
  const { isMoved, isUnseen } = ageOfAnswer(answer, asked)
  if (asked.after !== null) baseTree = asked.after
  await update($, follow, (state) =>
    settleAnswer(state, path, { answer, isOlder: isMoved || isUnseen, isDue: isMoved, at, took }),
  )
}

/** Asks the kit about one file. Runs in the background; whatever happens, the question ends. */
async function ask($: EngineInterface, path: string): Promise<void> {
  const query = followQuery(path)
  if (query === null || isAsking) return
  isAsking = true
  const start = await $.clock.now()
  try {
    await update($, follow, (state) => markAsking(state, path, start))
    if ((await read($, setup)).state !== 'ok') {
      const problem = await fullSetup($)
      if (problem !== null) return await block($, problem)
      await putSetup($, null)
    }
    const since = await $.clock.now()
    const before = await readTree($)
    const outcome = await askCurrent($, path, query)
    await record($, path, outcome, { before, after: await readTree($), since })
  } catch (cause) {
    const at = await $.clock.now()
    const problem = { text: errorMessage(cause), step: 'kit codeintel doctor' }
    await update($, follow, (state) => settleAnswer(state, path, { problem, at, took: at - start }))
  } finally {
    isAsking = false
    startClock($)
  }
}

/** The full question after a quick answer. It runs beside the quick ones, and a failure keeps the quick answer. */
async function complete($: EngineInterface, path: string): Promise<void> {
  const query = followQuery(path)
  if (query === null || isCompleting) return
  isCompleting = true
  try {
    const since = await $.clock.now()
    await update($, follow, (state) => markCompleting(state, path, since))
    const before = await readTree($)
    const outcome = await askFull($, path, query)
    if (outcome.status !== 'ok') {
      const problem = setupFromReason(outcome.message)
      await update($, follow, (state) => settleFull(state, path, { problem }))
      return
    }
    const { answer } = outcome
    const { isMoved, isUnseen } = ageOfAnswer(answer, { before, after: await readTree($) })
    await update($, follow, (state) =>
      settleFull(state, path, { answer, isMoved: isMoved || isUnseen }),
    )
  } catch (cause) {
    const problem = { text: errorMessage(cause), step: 'kit codeintel doctor' }
    await update($, follow, (state) => settleFull(state, path, { problem }))
  } finally {
    isCompleting = false
    startClock($)
  }
}

function put($: EngineInterface, question: Question, hasQuick: boolean): void {
  // The engine lets `$` go only to functions declared by name, so each is called by its own.
  if (!question.isQuick && hasQuick) void complete($, question.path).catch(() => undefined)
  else void ask($, question.path).catch(() => undefined)
}

async function isPaneShown($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some((pane) => pane.id === PANE && pane.isPlaced && pane.isShown)
}

/** One second of the clock; false once nothing is owed or nobody can see the pane. */
async function tick($: EngineInterface): Promise<boolean> {
  if (!(await isPaneShown($)) || (await read($, setup)).state === 'blocked') return false
  if (isTreeSuspect) {
    isTreeSuspect = false
    await compareTree($)
  }
  const state = await read($, follow)
  if (!isFollowing(state)) return false
  const at = await $.clock.now()
  await update($, now, () => at)
  const question = dueQuestion(state, at)
  if (question !== null) put($, question, state.quick !== 'no')
  return true
}

export function startClock($: EngineInterface): void {
  clock.start(
    (fn) => $.clock.every(TICK_MS, fn),
    () => tick($),
  )
}

/** A load or a hot reload: an answer that was on its way to the module before it is lost. */
export async function startFollowing($: EngineInterface, folder: string): Promise<void> {
  cwd = folder
  const state = await read($, follow)
  if (state.files.length === 0) return
  // The person may have updated the kit since, so the quick mode is looked for again.
  await update($, follow, (all) => ({
    ...all,
    quick: 'unknown' as const,
    asking: isAsking ? all.asking : null,
    completing: isCompleting ? all.completing : null,
  }))
  isTreeSuspect = true
  startClock($)
}

/** Looks at the setup again: the person may have done the step the pane named. */
export async function recheckSetup($: EngineInterface): Promise<void> {
  if ((await read($, setup)).state === 'blocked') await update($, setup, () => UNCHECKED)
  startClock($)
}

/** `/rfe`: the person may have updated the kit to one with the quick mode. */
export async function lookForQuick($: EngineInterface): Promise<void> {
  await update($, follow, (state) => ({ ...state, quick: 'unknown' as const }))
}

/** Files may have changed outside Claude's own edits, for example between two turns. */
export function suspectTree($: EngineInterface): void {
  isTreeSuspect = true
  startClock($)
}

/** The turn ended, so its edits have settled. */
export async function settleTurn($: EngineInterface): Promise<void> {
  if ((await read($, follow)).files.length === 0) return
  await update($, follow, (state): FollowState => ({ ...state, isTurnOver: true }))
  startClock($)
}

/** The path a finished tool call read or wrote, when the pane follows that file. */
function touchedFile(tool: string, call: object): { path: string; changed: boolean } | null {
  const changed = WRITES.has(tool)
  const file = (call as Record<string, unknown>).file_path
  if ((!changed && tool !== 'Read') || typeof file !== 'string') return null
  const path = followedPath(file, cwd)
  return followQuery(path) === null ? null : { path, changed }
}

/** Notes a finished tool call. Answers whether it touched a file the pane follows. */
export async function noteToolCall(
  $: EngineInterface,
  tool: string,
  call: object,
): Promise<boolean> {
  if (!(await isRailsApp($))) return false
  const touch = touchedFile(tool, call)
  if (touch !== null) {
    const at = await $.clock.now()
    await update($, follow, (state) => {
      const next = touchFollowed(state, { ...touch, at })
      return touch.changed ? markOlder(next, at) : next
    })
  }
  if (READERS.has(tool)) {
    if (touch !== null) startClock($)
    return touch !== null
  }
  isTreeSuspect = true
  await recheckSetup($)
  return touch !== null
}
