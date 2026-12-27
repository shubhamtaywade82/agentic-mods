// What the live RFE pane follows: the Rails files Claude touches, the kit's answer for each, and when
// the next question is due. Pure: the mod runs the processes and passes the clock. Nothing here
// analyses code; the kit and its provider own every relationship shown.

import { hasParentSegment, isAbsolutePath, normalizePath } from './paths'
import {
  MAX_ROWS_PER_LIST,
  type Caller,
  type CodeSymbol,
  type ImpactSnapshot,
} from './rfe-snapshot'

/** Rows kept per list. The pane is a glance; the counts carry the rest. */
const LIVE_ROWS = 12
const MAX_FILES = 8
/** The kit's own limit on a file path. */
const MAX_PATH = 200
const NEW_FILE_WAIT_MS = 2000
const MAX_REST_MS = 15_000

/** `keys` names every item, past the rows too: what two answers about one file are merged by. */
export type FollowList = { count: number; rows: string[]; keys: string[] }

export type FollowAnswer = {
  revision: string
  dirty: boolean
  stale: boolean
  /** Why the provider could not read the checkout, in its own words. */
  unread?: string
  symbols: FollowList
  direct: FollowList
  /** Null when the answer was read from source alone, which does not tell: unknown, not none. */
  transitive: FollowList | null
  data: FollowList | null
  tests: FollowList
}

/** Why there is no fresh answer, and the one command that may fix it. */
export type FollowProblem = { text: string; step: string | null }

export type FollowedFile = {
  path: string
  /** Edited in this session, not only read. */
  changed: boolean
  answer: FollowAnswer | null
  /** The working tree changed after the answer, or the provider did not see the last change. */
  isOlder: boolean
  /** Whether a question about this file is still owed. */
  isDue: boolean
  /** The answer is the quick one, and the full one is owed when the turn ends. */
  isFullDue: boolean
  problem: FollowProblem | null
}

export type FollowState = {
  /** The latest touched last. */
  files: FollowedFile[]
  asking: { path: string; since: number } | null
  /** A full question on its way beside the quick ones. */
  completing: { path: string; since: number } | null
  /** Whether the kit and its provider have the quick mode. */
  quick: 'unknown' | 'yes' | 'no'
  /** When the latest touch or change happened; edits have settled once this is long enough ago. */
  lastChangeAt: number
  lastDoneAt: number
  /** How long the last answer took: the rest between scans follows it. */
  lastTookMs: number
  isTurnOver: boolean
}

export const EMPTY_FOLLOW: FollowState = {
  files: [],
  asking: null,
  completing: null,
  quick: 'unknown',
  lastChangeAt: 0,
  lastDoneAt: 0,
  lastTookMs: 0,
  isTurnOver: false,
}

const APP_CLASS = /^(?:app\/[^/]+|lib)\/(?:concerns\/)?(.+)\.rb$/

function camelCase(segment: string): string {
  return segment
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

/**
 * The query to send with a file, or null for a file the pane does not follow. The kit requires a
 * query and scopes the analysis by it. The class the path names is the query the kit itself derives
 * for a model, service, controller or job, so it asks its provider once rather than twice.
 */
export function followQuery(file: string): string | null {
  const path = normalizePath(file)
  if (path.length > MAX_PATH || isAbsolutePath(path) || hasParentSegment(path)) return null
  const name = APP_CLASS.exec(path)?.[1]
  return name === undefined ? null : name.split('/').map(camelCase).join('::')
}

/** A tool's path as relative to the session's folder; a path outside it stays absolute. */
export function followedPath(path: string, cwd: string): string {
  const clean = normalizePath(path)
  const root = `${normalizePath(cwd).replace(/\/$/, '')}/`
  return clean.startsWith(root) ? clean.slice(root.length) : clean
}

function listOf<T>(
  items: readonly T[],
  row: (item: T) => string,
  key: (item: T) => string = row,
): FollowList {
  return {
    count: items.length,
    rows: items.slice(0, LIVE_ROWS).map(row),
    keys: items.map(key),
  }
}

/** A class and the file named after it, in one form: `Oauth::APIToken`, `app/models/oauth/api_token.rb`. */
const classKey = (key: string): string => (followQuery(key) ?? key).replace(/_/g, '').toLowerCase()

/**
 * Everything in `list`, then what only `extra` has. An item without a file goes by its class, so it also
 * stands for the file named after that class.
 */
export function mergedList(list: FollowList, extra: FollowList): FollowList {
  const classes = list.keys.filter((key) => !key.includes('/')).map(classKey)
  const known = new Set([...list.keys, ...classes])
  const isNew = (index: number): boolean => {
    const key = extra.keys[index] ?? ''
    return !known.has(key) && !known.has(classKey(key))
  }
  const keys = [...list.keys, ...extra.keys.filter((_, index) => isNew(index))]
  const rows = [...list.rows, ...extra.rows.filter((_, index) => isNew(index))]
  return { count: keys.length, rows: rows.slice(0, LIVE_ROWS), keys }
}

/** The provider cuts each list at 50 and the kit does not pass that on, so 50 means at least 50. */
export function countLabel(list: { count: number }): string {
  return list.count >= MAX_ROWS_PER_LIST ? `${MAX_ROWS_PER_LIST}+` : String(list.count)
}

const place = (item: CodeSymbol): string =>
  item.file === undefined || item.file === item.label ? item.label : `${item.label}  ${item.file}`
/** One answer names a caller by its file, the other by its class, so the file is what they share. */
const fileOf = (item: CodeSymbol): string => item.file ?? item.label
const caller = (item: Caller): string => `${place(item)}  [${item.confidence}]`

/** How Rails Flow Explorer (after 0.7.0) goes on once it has said why git did not read the checkout. */
const UNREAD_NOTE = " Rails Flow Explorer can't tell what changed here"
const MAX_REASON = 300

function unreadReason(risks: readonly string[]): string | null {
  const note = risks.find((risk) => risk.startsWith('Git ') && risk.includes(UNREAD_NOTE))
  if (note === undefined) return null
  const reason = note
    .slice(0, note.indexOf(UNREAD_NOTE))
    .replace(/\p{Cf}/gu, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
  return reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason
}

/** The compact form of an answer. Every relationship keeps the provider's own confidence word. */
export function answerFrom(impact: ImpactSnapshot): FollowAnswer {
  const { revision, dirty, stale } = impact.provenance
  const unread = unreadReason(impact.unverifiedRisks)
  return {
    revision,
    dirty,
    stale,
    ...(unread === null ? {} : { unread }),
    symbols: listOf(impact.matchedSymbols, (item) => `${item.label}  ${item.kind}`),
    direct: listOf(impact.invocationCallers.direct, caller, fileOf),
    transitive: listOf(impact.invocationCallers.transitive, caller),
    data: listOf(
      impact.dataDependencies,
      (item) => `${item.label}  ${item.relation}  [${item.confidence}]`,
    ),
    tests: listOf(impact.relatedTests, place, fileOf),
  }
}

/** The file the pane is about: the latest one Claude read or edited. */
export function currentFile(state: FollowState): FollowedFile | null {
  return state.files.at(-1) ?? null
}

/** Records a read or an edit of a followed file and makes it the current one. */
export function touchFollowed(
  state: FollowState,
  touch: { path: string; changed: boolean; at: number },
): FollowState {
  const known = state.files.find((file) => file.path === touch.path)
  const next: FollowedFile = known ?? {
    path: touch.path,
    changed: false,
    answer: null,
    isOlder: false,
    isDue: true,
    isFullDue: false,
    problem: null,
  }
  const others = state.files.filter((file) => file !== known)
  const kept = others.filter(
    (file, index) => file.path === state.asking?.path || others.length - index < MAX_FILES,
  )
  return {
    ...state,
    files: [...kept, { ...next, changed: next.changed || touch.changed }],
    lastChangeAt: touch.at,
    isTurnOver: false,
  }
}

/** The working tree changed: every answer describes an earlier one, and is owed again. */
export function markOlder(state: FollowState, at: number): FollowState {
  const files = state.files.map((file) => ({
    ...file,
    isOlder: file.answer !== null,
    isDue: true,
    isFullDue: false,
  }))
  return { ...state, files, lastChangeAt: at }
}

export function markAsking(state: FollowState, path: string, at: number): FollowState {
  // The quick question is the first of two at the end of a turn; the full one alone ends it.
  const isTurnOver = state.quick !== 'no' && state.isTurnOver
  return { ...state, asking: { path, since: at }, isTurnOver }
}

type Settled = { at: number; took: number } & (
  { answer: FollowAnswer; isOlder: boolean; isDue?: boolean } | { problem: FollowProblem }
)

/**
 * Stores what came back for a file. A failure keeps the answer the file had. An answer the tree has
 * moved past is owed again; one the provider built without seeing the last change is not, because
 * asking again would bring the same one.
 */
export function settleAnswer(state: FollowState, path: string, result: Settled): FollowState {
  const files = state.files.map((file) => {
    if (file.path !== path) return file
    if ('problem' in result) return { ...file, problem: result.problem, isDue: false }
    const { answer, isOlder, isDue = isOlder } = result
    return { ...file, answer, isOlder, isDue, isFullDue: answer.transitive === null, problem: null }
  })
  return { ...state, files, asking: null, lastDoneAt: result.at, lastTookMs: result.took }
}

/**
 * The file to ask about now, or null. One question at a time, and only about the current file. A
 * scan reads the whole app, so it waits until edits have settled and rests half of its own length
 * after the one before.
 */
export function dueFile(state: FollowState, at: number): string | null {
  const file = currentFile(state)
  if (state.asking !== null || file === null || !file.isDue) return null
  if (state.isTurnOver) return file.path
  const rest = Math.min(MAX_REST_MS, Math.max(NEW_FILE_WAIT_MS, state.lastTookMs / 2))
  const wait = file.answer === null ? NEW_FILE_WAIT_MS : rest
  const isRested = state.lastDoneAt === 0 || at - state.lastDoneAt >= rest
  return isRested && at - state.lastChangeAt >= wait ? file.path : null
}

/** True while something is owed or on its way, which is when the pane's clock has to run. */
export function isFollowing(state: FollowState): boolean {
  if (state.asking !== null || state.completing !== null) return true
  const file = currentFile(state)
  return file !== null && (file.isDue || (state.isTurnOver && file.isFullDue))
}

/** How many rows a text takes when it wraps at words, as the pane draws it. */
export function wrappedRows(text: string, width: number): number {
  let rows = 1
  let used = 0
  for (const word of text.split(' ')) {
    const isFitting = used === 0 || used + 1 + word.length <= width
    if (!isFitting) rows++
    used = isFitting && used > 0 ? used + 1 + word.length : word.length
    // A word longer than the pane breaks where the pane ends.
    rows += Math.max(0, Math.ceil(used / width) - 1)
    used = used > width ? used % width || width : used
  }
  return rows
}

/** How many rows each list gets: one each, then one more in turn while there is room and need. */
export function shareRows(lengths: readonly number[], room: number): number[] {
  const shares = lengths.map((length) => Math.min(1, length))
  let left = room - shares.reduce((sum, share) => sum + share, 0)
  while (left > 0) {
    const before = left
    lengths.forEach((length, index) => {
      if (left === 0 || (shares[index] ?? 0) >= length) return
      shares[index] = (shares[index] ?? 0) + 1
      left--
    })
    if (left === before) break
  }
  return shares
}
