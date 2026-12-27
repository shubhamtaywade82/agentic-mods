// The live RFE pane's state: which file it follows, when it asks the kit, and how old its answer is. Pure.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  EMPTY_FOLLOW,
  answerFrom,
  countLabel,
  currentFile,
  dueFile,
  followQuery,
  followedPath,
  markAsking,
  markOlder,
  settleAnswer,
  shareRows,
  touchFollowed,
  wrappedRows,
  type FollowState,
} from '../src/rfe-follow'
import { impactOf, type ImpactSnapshot } from '../src/rfe-snapshot'
import { sameTree, treeOf, unseenByProvider } from '../src/rfe-tree'
import { nextSetupStep, setupFromReason } from '../src/rfe-setup'
import {
  kitCodeChangedImpactArgv,
  kitCodeHealthArgv,
  parseKitCodeHealth,
  parseKitCodeImpact,
} from '../src/rfe-live'

const STORY = 'app/models/story.rb'
const TAG = 'app/models/tag.rb'

const RAW = {
  provenance: {
    repository: '894ef85937a5',
    revision: 'af5497b+dirty.c3b64ae0',
    dirty: true,
    generatedAt: '2026-12-26T20:52:38.308Z',
    stale: false,
  },
  changedFiles: [STORY],
  matchedSymbols: [{ id: 'model:Story', kind: 'model', label: 'Story', file: STORY }],
  invocationCallers: {
    direct: [
      {
        id: 'controller:StoriesController',
        kind: 'controller',
        label: 'StoriesController',
        file: 'app/controllers/stories_controller.rb',
        confidence: 'explicit',
        verification: 'confirmed',
      },
    ],
    transitive: [
      {
        id: 'route:GET:/s',
        kind: 'route',
        label: 'GET /s',
        file: 'config/routes.rb',
        confidence: 'inferred',
      },
    ],
  },
  dataDependencies: [
    {
      id: 'table:stories',
      kind: 'database_table',
      label: 'stories',
      relation: 'data_dependency',
      confidence: 'inferred',
    },
  ],
  relatedTests: [{ id: 'test:a', kind: 'test', label: 'spec/a_spec.rb', file: 'spec/a_spec.rb' }],
  unverifiedRisks: ['static'],
}
const envelope = (result: unknown): string =>
  JSON.stringify({ ok: true, tool: 'changed_impact', result })
const impact = (raw: unknown = RAW): ImpactSnapshot => {
  const parsed = impactOf(raw)
  assert.ok(parsed.ok)
  return parsed.value
}
const T0 = 1_000_000
const touched = (path: string, changed = false, at = T0): FollowState =>
  touchFollowed(EMPTY_FOLLOW, { path, changed, at })
const answered = (state: FollowState, path: string, at: number, took = 8000): FollowState =>
  settleAnswer(state, path, { answer: answerFrom(impact()), isOlder: false, at, took })

test('the query is the class the path names, so the kit asks its provider once', () => {
  assert.equal(followQuery('app/models/story.rb'), 'Story')
  assert.equal(
    followQuery('app/controllers/api/v1/user_stories_controller.rb'),
    'Api::V1::UserStoriesController',
  )
  assert.equal(followQuery('app/controllers/concerns/story_finder.rb'), 'StoryFinder')
  assert.equal(followQuery('app/workers/feed_worker.rb'), 'FeedWorker')
  assert.equal(followQuery('lib/billing/tax.rb'), 'Billing::Tax')
})

test("a tool's absolute path is followed as relative to the session's folder", () => {
  assert.equal(followedPath('/work/shop/app/models/a.rb', '/work/shop'), 'app/models/a.rb')
  assert.equal(followedPath('app/models/a.rb', '/work/shop'), 'app/models/a.rb')
  assert.equal(followQuery(followedPath('/work/shop2/app/models/a.rb', '/work/shop')), null)
})

test('only Ruby classes under app/ and lib/ are followed', () => {
  for (const path of [
    'app/views/stories/show.html.erb',
    'spec/models/story_spec.rb',
    'config/routes.rb',
    'db/schema.rb',
    'README.md',
    '/etc/app/models/x.rb',
    '../app/models/x.rb',
    'app/story.rb',
    `app/models/${'a'.repeat(300)}.rb`,
  ])
    assert.equal(followQuery(path), null, path)
})

test('the argv names one file and one query, as one JSON value', () => {
  assert.deepEqual(kitCodeChangedImpactArgv(STORY, 'Story', '.'), [
    'kit',
    'code',
    'changed_impact',
    '--args',
    `{"query":"Story","files":["${STORY}"]}`,
    '--project',
    '.',
  ])
  assert.deepEqual(kitCodeHealthArgv('.'), ['kit', 'code', 'health', '--project', '.'])
})

test("the kit's answer parses to an impact; any other shape is refused with a reason", () => {
  const good = parseKitCodeImpact(0, envelope({ status: 'ok', result: RAW }))
  assert.equal(good.status, 'ok')
  assert.deepEqual(parseKitCodeImpact(0, envelope({ status: 'disabled', reason: 'no section' })), {
    status: 'disabled',
    message: 'no section',
  })
  assert.deepEqual(parseKitCodeImpact(0, envelope({ status: 'refused', reason: 'nope' })), {
    status: 'refused',
    message: 'nope',
  })
  const unlabelled = structuredClone(RAW) as {
    invocationCallers: { direct: { confidence?: string }[] }
  }
  delete unlabelled.invocationCallers.direct[0]?.confidence
  assert.equal(
    parseKitCodeImpact(0, envelope({ status: 'ok', result: unlabelled })).status,
    'failed',
  )
  assert.equal(parseKitCodeImpact(0, 'not json').status, 'failed')
  assert.equal(parseKitCodeImpact(1, '', "kit: unknown command 'code'").status, 'unsupported')
  assert.equal(parseKitCodeImpact(1, '{"ok":false,"error":"required"}').status, 'failed')
})

test('health is ok only when the kit says the analyzer answers', () => {
  assert.deepEqual(
    parseKitCodeHealth(0, envelope({ status: 'ok', result: { ok: true, details: 'v5' } })),
    { status: 'ok' },
  )
  assert.deepEqual(
    parseKitCodeHealth(
      0,
      envelope({ status: 'ok', result: { ok: false, details: 'spawn rails-ai-context ENOENT' } }),
    ),
    { status: 'unavailable', message: 'spawn rails-ai-context ENOENT' },
  )
  assert.equal(parseKitCodeHealth(0, envelope({ status: 'ok', result: {} })).status, 'failed')
})

test('a wrapped text takes the rows its words need', () => {
  assert.equal(wrappedRows('', 10), 1)
  assert.equal(wrappedRows('one two', 7), 1)
  assert.equal(wrappedRows('one two', 6), 2)
  assert.equal(wrappedRows('aaaa bbbb cccc', 9), 2)
  assert.equal(wrappedRows('a'.repeat(25), 10), 3)
  assert.equal(wrappedRows(`ab ${'c'.repeat(20)} d`, 10), 4)
})

test("the provider's reason for not reading the checkout is kept, bounded and on one line", () => {
  const reasonOf = (...unverifiedRisks: string[]) =>
    answerFrom({ ...impact(), unverifiedRisks }).unread
  const tail =
    " Rails Flow Explorer can't tell what changed here, so it builds every answer afresh."
  assert.equal(
    reasonOf('Dynamic dispatch.', `Git was stopped before it finished.${tail}`),
    'Git was stopped before it finished.',
  )
  const long =
    reasonOf(`Git could not read it: \u001b[31mbad\nline ${'x'.repeat(900)}.${tail}`) ?? ''
  assert.match(long, /^Git could not read it: \[31mbad line x+…$/)
  assert.ok(long.length <= 300)
  assert.equal(reasonOf(`Git said \u202eno\u200b.${tail}`), 'Git said no.')
  assert.equal(reasonOf('Git history was not read.', `Something else.${tail}`), undefined)
  assert.equal('unread' in answerFrom(impact()), false)
})

test('an answer keeps its counts, a few labelled rows, and says when the provider cut a list', () => {
  const small = answerFrom(impact())
  assert.equal(small.revision, 'af5497b+dirty.c3b64ae0')
  assert.deepEqual(small.direct, {
    count: 1,
    rows: ['StoriesController  app/controllers/stories_controller.rb  [explicit]'],
    keys: ['app/controllers/stories_controller.rb'],
  })
  assert.match(small.transitive?.rows[0] ?? '', /\[inferred\]$/)
  assert.match(small.data?.rows[0] ?? '', /\[inferred\]$/)
  const many = structuredClone(RAW)
  const one = many.relatedTests[0]
  assert.ok(one)
  many.relatedTests = Array.from({ length: 50 }, (_, i) => ({ ...one, id: `t${i}` }))
  const cut = answerFrom(impact(many))
  assert.equal(cut.tests.count, 50)
  assert.ok(cut.tests.rows.length < 20)
  assert.equal(countLabel(cut.tests), '50+')
  assert.equal(countLabel(small.tests), '1')
})

test('a new file is asked for once it has been the latest for two seconds', () => {
  const state = touched(STORY)
  assert.equal(dueFile(state, T0 + 1000), null)
  assert.equal(dueFile(state, T0 + 2000), STORY)
  const moved = touchFollowed(state, { path: TAG, changed: false, at: T0 + 1500 })
  assert.equal(dueFile(moved, T0 + 2000), null)
  assert.equal(dueFile(moved, T0 + 3500), TAG)
})

test('one question at a time', () => {
  const asking = markAsking(touched(STORY), STORY, T0 + 2000)
  const moved = touchFollowed(asking, { path: TAG, changed: false, at: T0 + 2500 })
  assert.equal(dueFile(moved, T0 + 60_000), null)
  const done = answered(moved, STORY, T0 + 10_000)
  assert.equal(done.asking, null)
  assert.equal(dueFile(done, T0 + 10_000 + 4000), TAG)
})

test('an answer that still holds is not asked for again', () => {
  const state = answered(touched(STORY), STORY, T0 + 10_000)
  const again = touchFollowed(state, { path: STORY, changed: false, at: T0 + 20_000 })
  assert.equal(dueFile(again, T0 + 900_000), null)
})

test('an edit marks every answer older at once, keeps it, and asks only after edits settle', () => {
  const first = answered(touched(STORY), STORY, T0 + 10_000, 28_000)
  const edited = markOlder(
    touchFollowed(first, { path: STORY, changed: true, at: T0 + 100_000 }),
    T0 + 100_000,
  )
  const file = currentFile(edited)
  assert.equal(file?.isOlder, true)
  assert.equal(file?.changed, true)
  assert.equal(file?.answer?.direct.count, 1)
  // The wait is half of the last scan: 14 seconds here.
  assert.equal(dueFile(edited, T0 + 113_000), null)
  const more = markOlder(
    touchFollowed(edited, { path: STORY, changed: true, at: T0 + 112_000 }),
    T0 + 112_000,
  )
  assert.equal(dueFile(more, T0 + 125_000), null)
  assert.equal(dueFile(more, T0 + 126_000), STORY)
})

test('without the quick mode the end of the turn settles edits', () => {
  const edited = markOlder(answered(touched(STORY), STORY, T0 + 10_000, 28_000), T0 + 100_000)
  const over = { ...edited, isTurnOver: true, quick: 'no' as const }
  assert.equal(dueFile(over, T0 + 100_500), STORY)
  // Once only: files that keep changing after the turn do not start one scan right after another.
  const moved = settleAnswer(markAsking(over, STORY, T0 + 100_500), STORY, {
    answer: answerFrom(impact()),
    isOlder: true,
    at: T0 + 128_500,
    took: 28_000,
  })
  assert.equal(dueFile(moved, T0 + 129_000), null)
  assert.equal(dueFile(moved, T0 + 142_500), STORY)
})

test('scans rest between each other, so reading many files does not keep a core busy', () => {
  const done = answered(markAsking(touched(STORY), STORY, T0), STORY, T0 + 28_000, 28_000)
  const moved = touchFollowed(done, { path: TAG, changed: false, at: T0 + 28_000 })
  assert.equal(dueFile(moved, T0 + 41_000), null)
  assert.equal(dueFile(moved, T0 + 42_000), TAG)
})

test('an answer the tree has moved past is shown as older and asked for again', () => {
  const late = settleAnswer(touched(STORY), STORY, {
    answer: answerFrom(impact()),
    isOlder: true,
    at: T0 + 10_000,
    took: 8000,
  })
  assert.equal(currentFile(late)?.isOlder, true)
  assert.equal(dueFile(late, T0 + 14_000), STORY)
})

test('a file the kit could not answer for says why, and is asked again only after a change', () => {
  const failed = settleAnswer(touched(STORY), STORY, {
    problem: { text: 'refused', step: 'kit codeintel doctor' },
    at: T0 + 3000,
    took: 1000,
  })
  assert.equal(currentFile(failed)?.problem?.text, 'refused')
  assert.equal(dueFile(failed, T0 + 900_000), null)
  assert.equal(dueFile(markOlder(failed, T0 + 900_000), T0 + 902_000), STORY)
})

test('a failed refresh keeps the older answer beside the reason', () => {
  const older = markOlder(answered(touched(STORY), STORY, T0 + 10_000), T0 + 20_000)
  const failed = settleAnswer(older, STORY, {
    problem: { text: 'timed out', step: null },
    at: T0 + 30_000,
    took: 1000,
  })
  assert.equal(currentFile(failed)?.answer?.direct.count, 1)
  assert.equal(currentFile(failed)?.isOlder, true)
})

test('the list is bounded and never drops the file being asked about', () => {
  let state = markAsking(touched(STORY), STORY, T0)
  for (let i = 0; i < 20; i++)
    state = touchFollowed(state, { path: `app/models/m${i}.rb`, changed: false, at: T0 + i })
  assert.ok(state.files.length <= 9)
  assert.ok(state.files.some((file) => file.path === STORY))
  assert.equal(currentFile(state)?.path, 'app/models/m19.rb')
})

const STATUS =
  ' M app/models/story.rb\0?? app/models/new.rb\0?? .ai-kit/state/x.jsonl\0R  app/b.rb\0app/a.rb\0'

test("the tree is HEAD, git's status and file times, without the kit's own state", () => {
  const tree = treeOf('abc\n', STATUS, { 'app/models/story.rb': 1, 'app/models/new.rb': 2 })
  assert.ok(tree)
  assert.doesNotMatch(JSON.stringify(tree), /ai-kit/)
  assert.ok(
    sameTree(tree, treeOf('abc', STATUS, { 'app/models/story.rb': 1, 'app/models/new.rb': 2 })),
  )
  assert.ok(
    !sameTree(tree, treeOf('abd', STATUS, { 'app/models/story.rb': 1, 'app/models/new.rb': 2 })),
  )
  assert.ok(
    !sameTree(tree, treeOf('abc', STATUS, { 'app/models/story.rb': 5, 'app/models/new.rb': 2 })),
  )
  assert.ok(!sameTree(tree, treeOf('abc', '', {})))
  assert.ok(
    sameTree(treeOf('abc', '', {}), treeOf('abc', ' M README.md\0?? app/assets/x.css\0', {})),
  )
  assert.ok(!sameTree(treeOf('abc', '', {}), treeOf('abc', ' M Gemfile.lock\0', {})))
  assert.equal(treeOf(null, STATUS, {}), null)
  assert.ok(!sameTree(null, null), 'a tree that could not be read never counts as unchanged')
})

test('a second edit of a file not in git yet that the provider did not notice is caught', () => {
  const at = (time: number, story = 1) =>
    treeOf('abc', STATUS, { 'app/models/story.rb': story, 'app/models/new.rb': time })
  assert.equal(
    unseenByProvider({ tree: at(1), revision: 'r1' }, { tree: at(2), revision: 'r1' }),
    true,
  )
  assert.equal(
    unseenByProvider({ tree: at(1), revision: 'r1' }, { tree: at(2), revision: 'r2' }),
    false,
  )
  assert.equal(
    unseenByProvider({ tree: at(1), revision: 'r1' }, { tree: at(1), revision: 'r1' }),
    false,
  )
  assert.equal(
    unseenByProvider({ tree: at(1, 1), revision: 'r1' }, { tree: at(1, 2), revision: 'r1' }),
    false,
  )
  assert.equal(unseenByProvider(null, { tree: at(1), revision: 'r1' }), false)
})

test('setup names one next step, in the order the person has to do them', () => {
  const kitOk = { status: 'ok', version: '2.17.0' } as const
  assert.equal(
    nextSetupStep({
      kit: { status: 'unavailable', message: 'the kit is missing. Install it with: npm i' },
      profile: null,
    })?.step,
    'npm install -g @agentic-sdlc-kit/cli',
  )
  assert.equal(nextSetupStep({ kit: kitOk, profile: null })?.step, 'kit init .')
  assert.equal(nextSetupStep({ kit: kitOk, profile: 'name: shop\n' })?.step, 'kit codeintel setup')
  assert.equal(
    nextSetupStep({ kit: kitOk, profile: 'codeIntelligence:\n  provider: rails-flow-explorer\n' }),
    null,
  )
})

test("the kit's reasons map to the command that fixes them", () => {
  const step = (reason: string) => setupFromReason(reason).step
  assert.equal(
    step('External code-intelligence tool rfe_health failed: unknown_server'),
    'kit mcp install rails-flow-explorer',
  )
  assert.equal(
    step('External code-intelligence tool rfe_health failed: start_failed'),
    'npm install -g rfe-mcp',
  )
  assert.equal(step('spawn rails-ai-context ENOENT'), 'gem install rails-ai-context')
  assert.equal(step('anything else'), 'kit codeintel doctor')
})

test('rows go round the lists in turn, so a short list leaves its room to a long one', () => {
  assert.deepEqual(shareRows([12, 12, 1, 0], 9), [4, 4, 1, 0])
  assert.deepEqual(shareRows([12, 12], 5), [3, 2])
  assert.deepEqual(shareRows([3, 2], 40), [3, 2])
  // A pane with no room still names something from each list.
  assert.deepEqual(shareRows([12, 12], -4), [1, 1])
  assert.deepEqual(shareRows([], 5), [])
})
