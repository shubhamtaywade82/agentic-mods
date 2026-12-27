// The quick answer after an edit: what it may claim, when it is asked, and how the full one follows. Pure.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  EMPTY_FOLLOW,
  answerFrom,
  currentFile,
  isFollowing,
  markAsking,
  markOlder,
  settleAnswer,
  touchFollowed,
  type FollowAnswer,
  type FollowState,
} from '../src/rfe-follow'
import {
  dueQuestion,
  markCompleting,
  parseKitCodeQuickImpact,
  quickAnswerFrom,
  settleFull,
} from '../src/rfe-quick'
import { kitCodeChangedImpactArgv } from '../src/rfe-live'
import { impactOf } from '../src/rfe-snapshot'

const STORY = 'app/models/story.rb'
const TAG = 'app/models/tag.rb'
const T0 = 1_000_000
const REVISION = 'af5497b+dirty.c3b64ae0'

const symbol = (label: string, file: string, kind = 'model') => ({
  id: `${kind}:${label}`,
  kind,
  label,
  file,
})
const callers = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ...symbol(`Caller${i}`, `app/services/caller${i}.rb`, 'service'),
    confidence: 'explicit',
  }))
const quickRaw = (direct = 2, tests = 1) => ({
  provenance: {
    repository: 'r',
    revision: REVISION,
    dirty: true,
    generatedAt: '2026-12-27T06:00:00.000Z',
    stale: false,
  },
  scope: 'source',
  changedFiles: [STORY],
  matchedSymbols: [symbol('Story', STORY)],
  invocationCallers: { direct: callers(direct) },
  relatedTests: Array.from({ length: tests }, (_, i) => symbol(`spec/${i}`, `spec/${i}`, 'test')),
  notComputed: ['invocationCallers.transitive', 'dataDependencies', 'textualReferences'],
  unverifiedRisks: ['Read from source only.'],
})
const fullRaw = ({ direct = 2, tests = 3, symbols = [symbol('Story', STORY)] } = {}) => {
  const { scope: _scope, notComputed: _notComputed, ...rest } = quickRaw(direct, tests)
  return {
    ...rest,
    matchedSymbols: symbols,
    invocationCallers: {
      direct: callers(direct),
      transitive: [{ ...symbol('GET /s', 'config/routes.rb', 'route'), confidence: 'inferred' }],
    },
    dataDependencies: [
      { ...symbol('stories', 'db/schema.rb', 'table'), relation: 'reads', confidence: 'inferred' },
    ],
  }
}
const printed = (result: unknown) =>
  JSON.stringify({ ok: true, tool: 'changed_impact', result: { status: 'ok', result } })

const full = (options = {}): FollowAnswer => {
  const parsed = impactOf(fullRaw(options))
  assert.ok(parsed.ok)
  return answerFrom(parsed.value)
}
const quick = (direct = 2, tests = 1): FollowAnswer => {
  const parsed = parseKitCodeQuickImpact(0, printed(quickRaw(direct, tests)))
  assert.ok(parsed.status === 'ok' && !parsed.isFull)
  return quickAnswerFrom(parsed.impact)
}
const start = (path = STORY): FollowState =>
  touchFollowed({ ...EMPTY_FOLLOW, quick: 'yes' }, { path, changed: true, at: T0 })
const settled = (state: FollowState, answer: FollowAnswer, at = T0 + 3000): FollowState =>
  settleAnswer(state, STORY, { answer, isOlder: false, at, took: 1400 })
const turnOver = (state: FollowState): FollowState => ({ ...state, isTurnOver: true })

test('only the quick question carries sourceOnly', () => {
  const argsOf = (isQuick?: boolean) =>
    JSON.parse(kitCodeChangedImpactArgv(STORY, 'Story', '.', isQuick)[4] ?? '')
  assert.deepEqual(argsOf(true), { query: 'Story', files: [STORY], sourceOnly: true })
  assert.deepEqual(argsOf(false), { query: 'Story', files: [STORY] })
  assert.deepEqual(argsOf(), { query: 'Story', files: [STORY] })
})

test('a quick answer has callers and tests, and no indirect callers or data links rather than none', () => {
  const answer = quick()
  assert.equal(answer.direct.count, 2)
  assert.equal(answer.tests.count, 1)
  assert.equal(answer.transitive, null)
  assert.equal(answer.data, null)
})

test('a provider without the quick mode answers in full, and that is read as the full answer', () => {
  const parsed = parseKitCodeQuickImpact(0, printed(fullRaw()))
  assert.ok(parsed.status === 'ok')
  assert.equal(parsed.isFull, true)
  assert.equal(answerFrom(parsed.impact).transitive?.count, 1)
})

test('a kit without the quick mode is told apart from any other failure', () => {
  const refusal = (error: string) =>
    parseKitCodeQuickImpact(1, JSON.stringify({ ok: false, tool: 'changed_impact', error })).status
  assert.equal(
    refusal('invalid input: [{"code":"unrecognized_keys","keys":["sourceOnly"]}]'),
    'no-quick',
  )
  assert.equal(refusal('invalid input: [{"code":"too_big","path":["query"]}]'), 'failed')
  assert.equal(refusal('code intelligence is required by this project'), 'failed')
})

test('a quick answer that does not name what it left out is refused, not read as empty', () => {
  const { notComputed: _, ...silent } = quickRaw()
  assert.equal(parseKitCodeQuickImpact(0, printed(silent)).status, 'failed')
  const partly = { ...quickRaw(), notComputed: ['dataDependencies'] }
  assert.equal(parseKitCodeQuickImpact(0, printed(partly)).status, 'failed')
  const broken = { ...quickRaw(), relatedTests: undefined }
  assert.equal(parseKitCodeQuickImpact(0, printed(broken)).status, 'failed')
})

test('during a turn only the quick question is asked, a second after the last edit', () => {
  const state = start()
  assert.equal(dueQuestion(state, T0 + 500), null)
  assert.deepEqual(dueQuestion(state, T0 + 1000), { path: STORY, isQuick: true })
  const done = settled(state, quick())
  assert.equal(dueQuestion(done, T0 + 900_000), null)
  assert.equal(isFollowing(done), false)
})

test('when the turn ends the full question follows once', () => {
  const over = turnOver(settled(start(), quick()))
  assert.equal(isFollowing(over), true)
  assert.deepEqual(dueQuestion(over, T0 + 4000), { path: STORY, isQuick: false })
  const asking = markCompleting(over, STORY, T0 + 4000)
  assert.equal(dueQuestion(asking, T0 + 5000), null)
  assert.equal(isFollowing(asking), true)
  const done = settleFull(asking, STORY, { answer: full(), isMoved: false })
  assert.equal(currentFile(done)?.answer?.transitive?.count, 1)
  assert.equal(currentFile(done)?.answer?.tests.count, 3)
  assert.equal(dueQuestion(done, T0 + 900_000), null)
  assert.equal(isFollowing(done), false)
})

test('edits still owed at the end of the turn get the quick answer first', () => {
  const edited = turnOver(markOlder(settled(start(), quick()), T0 + 9900))
  assert.deepEqual(dueQuestion(edited, T0 + 10_000), { path: STORY, isQuick: true })
  const asked = markAsking(edited, STORY, T0 + 10_000)
  assert.equal(dueQuestion(asked, T0 + 11_000), null)
  const done = settled(asked, quick(), T0 + 12_000)
  assert.deepEqual(dueQuestion(done, T0 + 12_000), { path: STORY, isQuick: false })
})

test('a full question on its way does not hold up the next edit', () => {
  const asking = markCompleting(turnOver(settled(start(), quick())), STORY, T0 + 4000)
  const edited = markOlder(
    touchFollowed(asking, { path: STORY, changed: true, at: T0 + 8000 }),
    T0 + 8000,
  )
  assert.deepEqual(dueQuestion(edited, T0 + 9000), { path: STORY, isQuick: true })
})

test('a full answer the app has moved past never replaces a newer quick one', () => {
  const asking = markCompleting(turnOver(settled(start(), quick())), STORY, T0 + 4000)
  const edited = markOlder(asking, T0 + 8000)
  const newer = settled(edited, quick(5), T0 + 10_000)
  const late = settleFull(newer, STORY, { answer: full(), isMoved: true })
  assert.equal(currentFile(late)?.answer?.direct.count, 5)
  assert.equal(currentFile(late)?.isOlder, false)
  assert.equal(late.completing, null)
  // It is still owed, so the next end of a turn asks again.
  assert.deepEqual(dueQuestion(turnOver(late), T0 + 11_000), { path: STORY, isQuick: false })
})

test('callers that the quick answer confirmed do not vanish when the full one lacks the class', () => {
  const over = turnOver(settled(start(), quick(4)))
  const done = settleFull(over, STORY, {
    answer: full({ direct: 0, tests: 0, symbols: [] }),
    isMoved: false,
  })
  const answer = currentFile(done)?.answer
  assert.equal(answer?.direct.count, 4)
  assert.equal(answer?.tests.count, 1)
  assert.equal(answer?.symbols.count, 1)
  // The full answer says nothing about this class, so these stay unknown rather than none.
  assert.equal(answer?.transitive, null)
  assert.equal(answer?.data, null)
  assert.equal(currentFile(done)?.isFullDue, false)
  assert.equal(dueQuestion(done, T0 + 900_000), null)
})

test('a full question that fails keeps the quick answer beside the reason, and is not repeated', () => {
  const problem = { text: 'timed out', step: null }
  const done = settleFull(turnOver(settled(start(), quick())), STORY, { problem })
  assert.equal(currentFile(done)?.answer?.direct.count, 2)
  assert.equal(currentFile(done)?.problem?.text, 'timed out')
  assert.equal(dueQuestion(done, T0 + 900_000), null)
})

test('only the file the turn ended on is asked in full', () => {
  const other = touchFollowed(settled(start(), quick()), {
    path: TAG,
    changed: false,
    at: T0 + 5000,
  })
  const over = turnOver(
    settleAnswer(other, TAG, { answer: quick(), isOlder: false, at: T0 + 7000, took: 1400 }),
  )
  assert.deepEqual(dueQuestion(over, T0 + 8000), { path: TAG, isQuick: false })
})

test('without the quick mode the pane asks as before: in full, after edits settle', () => {
  const state = { ...start(), quick: 'no' as const }
  assert.equal(dueQuestion(state, T0 + 1500), null)
  assert.deepEqual(dueQuestion(state, T0 + 2000), { path: STORY, isQuick: false })
  const done = settleAnswer(state, STORY, {
    answer: full(),
    isOlder: false,
    at: T0 + 20_000,
    took: 18_000,
  })
  assert.equal(currentFile(done)?.isFullDue, false)
  assert.equal(dueQuestion(turnOver(done), T0 + 30_000), null)
})
