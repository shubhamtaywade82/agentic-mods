// The review band of the kit pane: the kit's verdict for one review run, `kit review <id> verdict --json`.
// The run id is never guessed and the kit's reviews are never listed: a run is named with
// `/nemesis review <id>`. Until then the review reads as not named. A refused or failed answer reads as
// unavailable, so it is never drawn as passed.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import {
  KIT_CONTEXT_INSTALL_HINT,
  kitReviewVerdictArgv,
  parseReviewStatus,
  reviewView,
  type ReviewState,
} from '@agentic-mods/core'

const KIT_TIMEOUT_MS = 30_000
const TAIL_CHARS = 600

const NOT_NAMED: ReviewState = {
  kind: 'unset',
  runId: null,
  reason: 'no review run is named: use /nemesis review <id>',
}

const kitReview = atom({ plugin: 'kit-bridge', key: 'review' } as const, NOT_NAMED, {
  shape: 'kit-review-1',
})

// Two refreshes for the same run share one kit call; a different run gets its own.
let inFlight: { runId: string; done: Promise<ReviewState> } | null = null

function tail(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > TAIL_CHARS ? `…${trimmed.slice(-TAIL_CHARS)}` : trimmed
}

function unavailable(runId: string, reason: string): ReviewState {
  return { kind: 'unavailable', runId, reason }
}

function failureOf(exitCode: number, stderr: string, stdout: string): string {
  if (exitCode === 127 || /not found|ENOENT/i.test(stderr)) return KIT_CONTEXT_INSTALL_HINT
  return `kit review verdict failed (exit ${exitCode}): ${tail(stderr || stdout)}`
}

async function fetchReview($: EngineInterface, runId: string): Promise<ReviewState> {
  const argv = kitReviewVerdictArgv(runId)
  if (argv === null) return unavailable(runId, `${runId} is not a kit review id`)
  try {
    const res = await $.process.run(argv, { timeoutMs: KIT_TIMEOUT_MS })
    const exitCode = res.exitCode ?? 1
    if (exitCode !== 0)
      return unavailable(runId, failureOf(exitCode, res.stderr ?? '', res.stdout ?? ''))
    const parsed = parseReviewStatus(res.stdout ?? '', runId)
    return parsed.ok
      ? { kind: 'ready', runId, status: parsed.value }
      : unavailable(runId, parsed.error)
  } catch (cause) {
    return unavailable(runId, cause instanceof Error ? cause.message : String(cause))
  }
}

/** Writes the answer only while its run is still the named one, so a late answer cannot replace a newer name. */
async function publish($: EngineInterface, runId: string, next: ReviewState): Promise<ReviewState> {
  const current = await read($, kitReview)
  if (current.kind !== 'unset' && current.runId === runId) await update($, kitReview, () => next)
  return next
}

function startFetch($: EngineInterface, runId: string): Promise<ReviewState> {
  const done = fetchReview($, runId).then((next) => publish($, runId, next))
  inFlight = { runId, done }
  return done.finally(() => {
    if (inFlight?.done === done) inFlight = null
  })
}

/** Asks the kit again for the named run. With no run named, it does nothing and returns the unset state. */
export async function refreshReview($: EngineInterface): Promise<ReviewState> {
  const current = await read($, kitReview)
  if (current.kind === 'unset') return current
  if (inFlight !== null && inFlight.runId === current.runId) return inFlight.done
  return startFetch($, current.runId)
}

/** The state the pane draws: the last published answer, or not named before any run is named. */
export async function currentReviewState($: EngineInterface): Promise<ReviewState> {
  return read($, kitReview)
}

/** `/nemesis review <id>`: names the run, shows it as awaiting the kit, and asks the kit now. */
async function nameRun($: EngineInterface, runId: string): Promise<ReviewState> {
  const awaiting = unavailable(runId, 'the kit has not answered for this run yet')
  await update($, kitReview, () => awaiting)
  return refreshReview($)
}

const REVIEW_SUB = /^review(?:\s+(.*))?$/

/**
 * Handles the `review` subcommand of `/nemesis`. Returns null for any other subcommand, so the caller can
 * keep its own usage text for those.
 */
export async function reviewSubcommand($: EngineInterface, sub: string): Promise<string | null> {
  const match = REVIEW_SUB.exec(sub)
  if (match === null) return null
  const runId = (match[1] ?? '').trim()
  if (kitReviewVerdictArgv(runId) === null) return 'Usage: /nemesis review <id>'
  const view = reviewView(await nameRun($, runId))
  return [view.title, ...view.lines].join('\n')
}
