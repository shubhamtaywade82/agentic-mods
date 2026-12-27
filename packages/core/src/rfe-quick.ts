// The quick question about an edited file: Rails Flow Explorer reads the source alone and answers in a
// second or two, without indirect callers and data links. The full question follows once, when the turn
// ends. Pure: the mod runs the processes and passes the clock.

import {
  answerFrom,
  currentFile,
  dueFile,
  type FollowAnswer,
  type FollowList,
  type FollowProblem,
  type FollowState,
} from './rfe-follow'
import { parseKitCodeAnswer, type ImpactOutcome } from './rfe-live'
import { impactOf, type ImpactSnapshot } from './rfe-snapshot'

/** Enough for the edits of one step to land together. */
const QUICK_WAIT_MS = 1000
const LEFT_OUT = ['invocationCallers.transitive', 'dataDependencies']

export type QuickOutcome =
  /** `isFull`: the provider has no quick mode and gave its whole answer. */
  | { status: 'ok'; impact: ImpactSnapshot; isFull: boolean }
  /** The kit has no quick mode, so nothing was asked. */
  | { status: 'no-quick' }
  | Exclude<ImpactOutcome, { status: 'ok' }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** How a kit that does not know the argument refuses it: its input check names the key. */
const isUnknownArgument = (message: string): boolean =>
  /invalid input/.test(message) && /unrecognized/i.test(message) && message.includes('sourceOnly')

/** The quick body in the shape of a full one. What it left out has to be named, or it is not trusted. */
function widened(body: Record<string, unknown>): unknown {
  const { notComputed, invocationCallers } = body
  if (!Array.isArray(notComputed) || !LEFT_OUT.every((name) => notComputed.includes(name)))
    return null
  return {
    ...body,
    invocationCallers: {
      ...(isRecord(invocationCallers) ? invocationCallers : {}),
      transitive: [],
    },
    dataDependencies: [],
  }
}

/** Reads the answer to a quick question with the same strict check as a full one. */
export function parseKitCodeQuickImpact(
  exitCode: number,
  stdout: string,
  stderr = '',
): QuickOutcome {
  const answer = parseKitCodeAnswer(exitCode, stdout, stderr)
  if (answer.status === 'failed' && isUnknownArgument(answer.message)) return { status: 'no-quick' }
  if (answer.status !== 'ok') return answer
  const isQuick = isRecord(answer.body) && answer.body.scope === 'source'
  const parsed = impactOf(isQuick ? widened(answer.body as Record<string, unknown>) : answer.body)
  return parsed.ok
    ? { status: 'ok', impact: parsed.value, isFull: !isQuick }
    : { status: 'failed', message: parsed.error }
}

export function quickAnswerFrom(impact: ImpactSnapshot): FollowAnswer {
  return { ...answerFrom(impact), transitive: null, data: null }
}

export type Question = { path: string; isQuick: boolean }

function isQuickReady(state: FollowState, at: number): boolean {
  if (state.isTurnOver) return true
  const hasRested = state.lastDoneAt === 0 || at - state.lastDoneAt >= state.lastTookMs / 2
  return hasRested && at - state.lastChangeAt >= QUICK_WAIT_MS
}

/**
 * The question to ask now, or null. The quick one after each edit; the full one when the turn is over and
 * the quick answer stands. Without the quick mode only the full question is left, on its own slower rhythm.
 */
export function dueQuestion(state: FollowState, at: number): Question | null {
  if (state.quick === 'no') {
    const path = dueFile(state, at)
    return path === null ? null : { path, isQuick: false }
  }
  const file = currentFile(state)
  if (file === null || state.asking !== null) return null
  if (file.isDue) return isQuickReady(state, at) ? { path: file.path, isQuick: true } : null
  const isFullReady = state.isTurnOver && file.isFullDue && state.completing === null
  return isFullReady ? { path: file.path, isQuick: false } : null
}

/** A full question is on its way. It does not hold up the quick ones. */
export function markCompleting(state: FollowState, path: string, at: number): FollowState {
  return { ...state, completing: { path, since: at } }
}

const longer = (a: FollowList, b: FollowList): FollowList => (a.count > b.count ? a : b)

/**
 * The full answer, with what the quick one confirmed on the same tree. The provider's graph has no class
 * for some files, such as serializers, and then says nothing about them: that is not "no callers".
 */
function completed(quick: FollowAnswer | null, full: FollowAnswer): FollowAnswer {
  if (quick === null || quick.revision !== full.revision) return full
  const isKnown =
    quick.symbols.count === 0 || full.symbols.rows.some((row) => quick.symbols.rows.includes(row))
  return {
    ...full,
    symbols: longer(quick.symbols, full.symbols),
    direct: longer(quick.direct, full.direct),
    tests: longer(quick.tests, full.tests),
    ...(isKnown ? {} : { transitive: null, data: null }),
  }
}

type FullResult = { answer: FollowAnswer; isMoved: boolean } | { problem: FollowProblem }

/** Stores the full answer, unless the app moved on: then the quick answer is newer, and the full one is owed. */
export function settleFull(state: FollowState, path: string, result: FullResult): FollowState {
  const files = state.files.map((file) => {
    if (file.path !== path) return file
    if ('problem' in result) return { ...file, problem: result.problem, isFullDue: false }
    if (result.isMoved || file.isOlder) return file
    return {
      ...file,
      answer: completed(file.answer, result.answer),
      isFullDue: false,
      problem: null,
    }
  })
  return { ...state, files, completing: null }
}
