// The kit's full requiredAction set and the bridge's decision for each. Review steps and held features
// are reported with the kit's own text and never driven by the bridge. A hold with no open question is
// refused rather than guessed at.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  executesVerification,
  kitDisposition,
  kitPhaseArgv,
  parseKitNextAction,
  renderKitAction,
  type KitNextAction,
} from '../src/kit-bridge'

const RUN_BASE = {
  schemaVersion: 1,
  featureId: 'FEATURE-001',
  status: 'in_progress',
  verificationCommand: [],
  nextInvocation: 'kit feature FEATURE-001 status',
  blockingQuestions: [],
  advisoryLessons: [],
  constraints: { timeoutMs: 60000, maxOutputBytes: 10485760 },
}

function action(overrides: Record<string, unknown>): KitNextAction {
  const result = parseKitNextAction(JSON.stringify({ ...RUN_BASE, ...overrides }))
  if (!result.ok) assert.fail(result.error)
  return result.value
}

const KIT_ACTIONS = [
  'feature.start',
  'task.red',
  'task.green',
  'task.refactor',
  'feature.verify',
  'run.completed',
  'review.start',
  'review.collect',
  'review.analyze',
  'review.resolve',
  'review.verify',
  'human.clarification',
] as const

test('the bridge accepts every requiredAction the kit defines, and no other', () => {
  for (const requiredAction of KIT_ACTIONS) {
    const taskScoped = requiredAction.startsWith('task.')
    const result = parseKitNextAction(
      JSON.stringify({
        ...RUN_BASE,
        requiredAction,
        ...(taskScoped ? { taskId: 'TASK-001', phase: requiredAction.slice(5) } : {}),
      }),
    )
    assert.equal(result.ok, true, `${requiredAction} should parse`)
  }
  for (const near of ['review.finalize', 'human.approve', 'review', 'human.clarify']) {
    assert.equal(
      parseKitNextAction(JSON.stringify({ ...RUN_BASE, requiredAction: near })).ok,
      false,
    )
  }
})

test('a feature start and a task phase are driven, with argv built from the structured fields', () => {
  assert.deepEqual(
    kitDisposition(
      'feature',
      'FEATURE-001',
      action({ requiredAction: 'feature.start', status: 'pending' }),
    ),
    { kind: 'drive', argv: ['kit', 'feature', 'FEATURE-001', 'start'] },
  )
  const red = action({ requiredAction: 'task.red', taskId: 'TASK-001', phase: 'red' })
  assert.deepEqual(kitDisposition('feature', 'FEATURE-001', red), {
    kind: 'drive',
    argv: ['kit', 'feature', 'FEATURE-001', 'red', 'TASK-001'],
  })
})

test('a held feature is reported with its open questions, and nothing is launched for it', () => {
  const held = action({
    requiredAction: 'human.clarification',
    blockingQuestions: ['Should the export include archived records?'],
    nextInvocation: 'kit elicit FEATURE-001',
  })
  assert.deepEqual(kitDisposition('feature', 'FEATURE-001', held), {
    kind: 'held',
    questions: ['Should the export include archived records?'],
  })
  assert.equal(kitPhaseArgv('feature', 'FEATURE-001', held), null)
  assert.equal(executesVerification(held), false)
})

test('a hold that names no open question is refused, not guessed at', () => {
  const held = action({ requiredAction: 'human.clarification', blockingQuestions: [] })
  assert.deepEqual(kitDisposition('feature', 'FEATURE-001', held), {
    kind: 'refused',
    reason: 'kit holds the feature for a human but names no open question',
  })
})

test('each review step is returned with the kit invocation, and the bridge runs none of them', () => {
  for (const requiredAction of [
    'review.start',
    'review.collect',
    'review.analyze',
    'review.resolve',
    'review.verify',
  ] as const) {
    const step = action({ requiredAction, nextInvocation: 'kit review FEATURE-001 collect' })
    assert.deepEqual(kitDisposition('feature', 'FEATURE-001', step), {
      kind: 'review',
      invocation: 'kit review FEATURE-001 collect',
    })
    assert.equal(kitPhaseArgv('feature', 'FEATURE-001', step), null)
    assert.equal(executesVerification(step), false)
  }
})

test('run completion has no command, and an answer for another run is refused', () => {
  assert.deepEqual(
    kitDisposition('feature', 'FEATURE-001', action({ requiredAction: 'run.completed' })),
    { kind: 'done' },
  )
  const other = action({ featureId: 'FEATURE-002', requiredAction: 'feature.start' })
  assert.equal(kitDisposition('feature', 'FEATURE-001', other).kind, 'refused')
})

test('the rendered hold shows each open question, and the rendered review shows the kit command', () => {
  const held = action({
    requiredAction: 'human.clarification',
    blockingQuestions: ['Should the export include archived records?'],
    nextInvocation: 'kit elicit FEATURE-001',
  })
  const heldText = renderKitAction(held, 'feature')
  assert.match(heldText, /Waiting on a human: Should the export include archived records\?/)
  const review = action({
    requiredAction: 'review.collect',
    nextInvocation: 'kit review FEATURE-001 collect',
  })
  assert.match(renderKitAction(review, 'feature'), /Next: kit review FEATURE-001 collect/)
})
