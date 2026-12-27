// Draws the live side of the pane: the file Claude is on, what the kit said about it and how old that
// is, then the other files of the session. Nothing here decides a relationship or its confidence.

import {
  countLabel,
  currentFile,
  shareRows,
  wrappedRows,
  type FollowAnswer,
  type FollowList,
  type FollowState,
  type FollowedFile,
} from '@agentic-mods/core'
import {
  chip,
  empty,
  header,
  mark,
  statusLook,
  verdictLook,
  type Kit,
} from '../../../packages/core/src/ui'
import type { RfeSetup } from '../types'

const DEFAULT_BODY_ROWS = 30
/** The title, the file, its counts, the age line, the closing note and the gaps between them. */
const FIXED_ROWS = 9
/** A list's gap, its title and the line that says how many more there are. */
const LIST_FRAME_ROWS = 3
const DEFAULT_BODY_COLUMNS = 80
const TITLE = 'RFE live'
/** Draws no section; `restOf` says why. */
const NOT_KNOWN: FollowList = { count: 0, rows: [], keys: [] }
const SLOWER = 'Answers come faster after each edit with a newer Kit and rfe-mcp.'

type LiveInput = {
  follow: FollowState
  setup: RfeSetup
  at: number
  rows?: number
  columns?: number
}

/** An answer Rails Flow Explorer built without git's word carries no revision to compare. */
const isUndated = (answer: FollowAnswer): boolean => answer.revision.startsWith('working-tree')

function ageOf(file: FollowedFile): { word: string; verdict: string; text: string } {
  const { answer } = file
  if (answer === null) return { word: 'waiting', verdict: 'UNKNOWN', text: '' }
  if (answer.stale)
    return { word: 'stale', verdict: 'STALE', text: `the provider calls ${answer.revision} stale` }
  if (file.isOlder)
    return { word: 'older', verdict: 'STALE', text: 'from before the last change to the app' }
  // Git can name the commit and still fail on the changes, so a revision alone proves nothing.
  if (answer.unread !== undefined)
    return { word: 'unknown', verdict: 'UNKNOWN', text: answer.unread }
  if (isUndated(answer))
    return { word: 'unknown', verdict: 'UNKNOWN', text: 'no git here, so its age is not known' }
  return { word: 'current', verdict: 'PASS', text: `matches the app at ${answer.revision}` }
}

function badge(kit: Kit, input: LiveInput, file: FollowedFile) {
  const { asking } = input.follow
  if (asking !== null && asking.path === file.path) {
    const seconds = Math.max(0, Math.round((input.at - asking.since) / 1000))
    return chip(kit, `checking ${seconds}s`, statusLook('running'))
  }
  if (file.answer === null && file.isDue) return chip(kit, 'next', verdictLook('UNKNOWN'))
  if (file.answer === null) return chip(kit, 'no answer', verdictLook('WARN'))
  const age = ageOf(file)
  return chip(kit, age.word, verdictLook(age.verdict))
}

const counted = (list: FollowList, one: string): string =>
  `${countLabel(list)} ${one}${list.count === 1 ? '' : 's'}`

function countsLine(answer: FollowAnswer): string {
  return [
    counted(answer.direct, 'caller'),
    ...(answer.transitive === null ? [] : [counted(answer.transitive, 'indirect caller')]),
    ...(answer.data === null ? [] : [counted(answer.data, 'data link')]),
    counted(answer.tests, 'test'),
  ].join(' · ')
}

function section(kit: Kit, title: string, list: FollowList, max: number) {
  const { Box, Text } = kit
  const shown = list.rows.slice(0, max)
  const hidden = list.count - shown.length
  const more = countLabel(list).endsWith('+') ? `at least ${hidden}` : `${hidden}`
  return (
    <Box key={title} flexDirection="column" marginTop={1}>
      <Text weight="bold">
        {title} ({countLabel(list)})
      </Text>
      {shown.map((row) => (
        <Text dimColor wrap="truncate-end">
          {row}
        </Text>
      ))}
      {hidden > 0 ? <Text dimColor>{`  … ${more} more`}</Text> : null}
    </Box>
  )
}

/** Where the lists of a quick answer stand: they are unknown so far, which is not the same as none. */
function restOf(input: LiveInput, file: FollowedFile): string | null {
  if (file.answer === null || file.answer.transitive !== null) return null
  const { completing } = input.follow
  if (completing !== null && completing.path === file.path) {
    const seconds = Math.max(0, Math.round((input.at - completing.since) / 1000))
    return `Indirect callers and data links: checking ${seconds}s`
  }
  return file.isFullDue || file.isDue
    ? 'Indirect callers and data links: checked when the turn ends'
    : 'Indirect callers and data links: not known for this file'
}

function details(kit: Kit, answer: FollowAnswer, rows: number) {
  const { Box, Text } = kit
  const lists: [string, FollowList][] = [
    ['Symbols', answer.symbols],
    ['Direct callers', answer.direct],
    ['Indirect callers', answer.transitive ?? NOT_KNOWN],
    ['Data dependencies', answer.data ?? NOT_KNOWN],
    ['Related tests', answer.tests],
  ]
  const filled = lists.filter(([, list]) => list.count > 0)
  if (filled.length === 0)
    return <Text dimColor>Rails Flow Explorer found nothing for this file.</Text>
  const shares = shareRows(
    filled.map(([, list]) => list.rows.length),
    rows - filled.length * LIST_FRAME_ROWS,
  )
  return (
    <Box flexDirection="column">
      {filled.map(([title, list], index) => section(kit, title, list, shares[index] ?? 0))}
      {answer.direct.count === 0 ? (
        <Text dimColor>No direct callers found, which is not proof that there are none.</Text>
      ) : null}
    </Box>
  )
}

function problemLines(kit: Kit, text: string, step: string | null) {
  const { Box, Text } = kit
  return (
    <Box flexDirection="column">
      {mark(kit, text, verdictLook('WARN'))}
      {step === null ? null : <Text color="suggestion">→ {step}</Text>}
    </Box>
  )
}

function otherRow(kit: Kit, file: FollowedFile) {
  const { Box, Text } = kit
  const age = ageOf(file)
  const counts = file.answer === null ? 'not asked yet' : countsLine(file.answer)
  return (
    <Box key={file.path} flexDirection="row" justifyContent="space-between">
      <Text wrap="truncate-end">{`${file.changed ? '✎' : '·'} ${file.path}  ${counts}`}</Text>
      <Text dimColor>{file.answer === null || age.word === 'current' ? '' : age.word}</Text>
    </Box>
  )
}

function blocked(kit: Kit, setup: RfeSetup) {
  const { Box, Text } = kit
  const problem = setup.problem ?? { text: 'The Kit cannot be asked yet.', step: null }
  return (
    <Box flexDirection="column">
      {header(kit, { title: TITLE, badge: chip(kit, 'one step left', verdictLook('WARN')) })}
      {problemLines(kit, problem.text, problem.step)}
      <Text dimColor>The pane goes on by itself once that is done.</Text>
    </Box>
  )
}

/** The live view. An answer is always drawn with its age, and a reason never as an empty result. */
export function renderFollow(kit: Kit, input: LiveInput) {
  const { Box, Text } = kit
  if (input.setup.state === 'blocked') return blocked(kit, input.setup)
  const file = currentFile(input.follow)
  if (file === null) {
    return (
      <Box flexDirection="column">
        {header(kit, { title: TITLE })}
        {empty(kit, 'Follows the Ruby classes under app/ and lib/ that Claude reads and edits.')}
      </Box>
    )
  }
  const others = input.follow.files.slice(0, -1).reverse()
  // Until the current file has an answer, the latest one stays up under its own name.
  const drawn =
    file.answer !== null ? file : (others.find((other) => other.answer !== null) ?? null)
  const age = ageOf(file)
  // A reason says what the person can do about it, so it is never cut to one line.
  const hasReason = file.answer !== null && age.text === file.answer.unread
  const ageLine = `${verdictLook(age.verdict).glyph} ${age.word}: ${age.text}`
  const extra = hasReason ? wrappedRows(ageLine, input.columns ?? DEFAULT_BODY_COLUMNS) - 1 : 0
  const rest = drawn === null ? null : restOf(input, drawn)
  const isSlower = input.follow.quick === 'no'
  const taken = FIXED_ROWS + others.length + extra + (rest === null ? 0 : 2) + (isSlower ? 1 : 0)
  const rows = (input.rows ?? DEFAULT_BODY_ROWS) - taken
  return (
    <Box flexDirection="column">
      {header(kit, { title: TITLE, badge: badge(kit, input, file) })}
      <Text wrap="truncate-end">
        <Text weight="bold">{file.path}</Text>
        <Text dimColor>{file.changed ? '  edited' : '  read'}</Text>
      </Text>
      {file.answer === null ? null : (
        <Text color={verdictLook(age.verdict).tone} wrap={hasReason ? 'wrap' : 'truncate-end'}>
          {ageLine}
        </Text>
      )}
      {file.problem === null ? null : problemLines(kit, file.problem.text, file.problem.step)}
      {drawn === null || drawn === file ? null : (
        <Box marginTop={1}>
          <Text dimColor wrap="truncate-end">{`Last answer, for ${drawn.path}:`}</Text>
        </Box>
      )}
      {drawn?.answer == null ? null : details(kit, drawn.answer, rows)}
      {rest === null ? null : (
        <Box marginTop={1}>
          <Text dimColor wrap="truncate-end">
            {rest}
          </Text>
        </Box>
      )}
      {others.length === 0 ? null : (
        <Box flexDirection="column" marginTop={1}>
          <Text weight="bold">Earlier in this session</Text>
          {others.map((other) => otherRow(kit, other))}
        </Box>
      )}
      <Box flexDirection="column" marginTop={1}>
        <Text dimColor wrap="wrap">
          Static analysis: [inferred] links are not runtime facts.
        </Text>
        {isSlower ? (
          <Text dimColor wrap="truncate-end">
            {SLOWER}
          </Text>
        ) : null}
      </Box>
    </Box>
  )
}

/** One line for the chat about where the live view stands. */
export function followLine(state: FollowState): string {
  const file = currentFile(state)
  if (file === null)
    return 'RFE live: waiting for Claude to read or edit a class under app/ or lib/.'
  if (file.answer === null)
    return file.problem === null
      ? `RFE live: ${file.path}, no answer yet.`
      : `RFE live: ${file.path}, ${file.problem.text}`
  return `RFE live: ${file.path}, ${countsLine(file.answer)}; ${ageOf(file).word}.`
}
