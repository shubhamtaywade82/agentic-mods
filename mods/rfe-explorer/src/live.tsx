// The live RFE search: `/rfe search <query>` runs `kit code search` in the project and shows what the kit
// answered, with the kit's own provenance. The mod does not search, index or read the repository: the kit
// owns the answer, and the core parser refuses any output that is not the documented shape.

import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import {
  MAX_ROWS_PER_LIST,
  checkKitVersion,
  kitCodeSearchArgv,
  kitVersionArgv,
  parseKitCodeSearch,
  type LiveOutcome,
} from '@agentic-mods/core'
import { empty, header, type Kit } from '../../../packages/core/src/ui'

export type LiveState = { query: string | null; outcome: LiveOutcome | null }

export const IDLE_LIVE: LiveState = { query: null, outcome: null }

export const liveView = atom({ plugin: 'rfe-explorer', key: 'live' } as const, IDLE_LIVE, {
  shape: 'rfe-live-1',
})

const VERSION_TIMEOUT_MS = 10_000
const LIVE_TIMEOUT_MS = 60_000
const MAX_QUERY_CHARS = 200

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 'es'}`
}

/** One line for the chat: what the kit said, with its revision and whether the answer is trustworthy as-is. */
export function summarise(query: string, outcome: LiveOutcome): string {
  if (outcome.status !== 'ok') return `RFE search ${outcome.status}: ${outcome.message}`
  const { search } = outcome
  const state = search.stale
    ? ', marked stale by the kit'
    : search.dirty
      ? ', uncommitted changes'
      : ''
  return `RFE search "${query}": ${plural(search.matches.length, 'match')} at ${search.revision}${state}.`
}

/** The version check runs first: a missing or older kit is reported as such, before any search is attempted. */
async function askKit($: EngineInterface, query: string): Promise<LiveOutcome> {
  try {
    const version = await $.process.run(kitVersionArgv(), { timeoutMs: VERSION_TIMEOUT_MS })
    const check = checkKitVersion(version.exitCode, version.stdout ?? '')
    if (check.status !== 'ok') return { status: check.status, message: check.message }
    const res = await $.process.run(kitCodeSearchArgv(query, '.'), { timeoutMs: LIVE_TIMEOUT_MS })
    return parseKitCodeSearch(query, res.exitCode, res.stdout ?? '', res.stderr ?? '')
  } catch (cause) {
    return { status: 'failed', message: cause instanceof Error ? cause.message : String(cause) }
  }
}

/** Runs the search, keeps its outcome for the pane, and returns the chat line. */
export async function runLiveSearch($: EngineInterface, rawQuery: string): Promise<string> {
  const query = rawQuery.trim()
  if (query === '') return 'Usage: /rfe search <query>'
  if (query.length > MAX_QUERY_CHARS)
    return `The query is longer than ${MAX_QUERY_CHARS} characters.`
  const outcome = await askKit($, query)
  await update($, liveView, () => ({ query, outcome }))
  return summarise(query, outcome)
}

function noticeFor(search: { stale: boolean; dirty: boolean }): string {
  if (search.stale) return 'The kit marked this answer stale.'
  return search.dirty ? 'The checkout has uncommitted changes.' : 'The checkout is clean.'
}

/** The live pane. Only a parsed outcome is rendered; a refused answer is shown as its reason, never as data. */
export function renderLive(kit: Kit, live: LiveState) {
  const { Box, Text } = kit
  const outcome = live.outcome
  if (outcome === null) {
    return empty(kit, 'No live search run yet.', '/rfe search <query>')
  }
  if (outcome.status !== 'ok') {
    return (
      <Box flexDirection="column">
        {header(kit, { title: 'RFE live search', meta: live.query ?? '' })}
        {empty(kit, `${outcome.status}: ${outcome.message}`, '/rfe returns to the impact snapshot')}
      </Box>
    )
  }
  const { search } = outcome
  const shown = search.matches.slice(0, MAX_ROWS_PER_LIST)
  return (
    <Box flexDirection="column">
      {header(kit, { title: 'RFE live search', meta: `${search.query} · ${search.revision}` })}
      <Text dimColor wrap="truncate-end">
        {noticeFor(search)}
      </Text>
      {search.matches.length === 0 ? <Text dimColor>No matches.</Text> : null}
      {shown.map((m) => (
        <Text wrap="truncate-end">{`${m.label}  ${m.file ?? m.kind}${m.matchedBy ? `  [${m.matchedBy}]` : ''}`}</Text>
      ))}
      {search.matches.length > shown.length ? (
        <Text dimColor>+{search.matches.length - shown.length} more match(es) not shown</Text>
      ) : null}
      {search.notes.map((note) => (
        <Text dimColor wrap="wrap">
          {note}
        </Text>
      ))}
    </Box>
  )
}
