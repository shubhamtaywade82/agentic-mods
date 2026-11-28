// The kit's constitution verdict in release readiness, and the requirement read without the kit.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { assessReadiness, type ReadinessInput } from '../src/readiness'
import { kitVerdictFor, profileRequiresConstitution } from '../src/kit-context'

const PASSING: ReadinessInput = {
  contract: { active: true, violations: 0, mode: 'warn' },
  evidence: { overall: 'PASS', checks: [{ check: 'test', verdict: 'PASS', reason: 'ok' }] },
  review: { verdict: 'PASS', reason: 'no open findings' },
  architecture: { verdict: 'PASS', reason: 'clean' },
}

const itemOf = (input: ReadinessInput, label: string) =>
  assessReadiness(input).items.find((i) => i.label === label)

test('an absent kit input changes nothing: no constitution item', () => {
  assert.equal(itemOf(PASSING, 'Constitution'), undefined)
  assert.equal(assessReadiness(PASSING).verdict, 'READY')
})

test('an advisory constitution adds no item and does not block', () => {
  const input = { ...PASSING, kit: { required: false, verdict: 'failing' as const, reason: 'x' } }
  assert.equal(itemOf(input, 'Constitution'), undefined)
  assert.equal(assessReadiness(input).verdict, 'READY')
})

test('a required, passing constitution is READY', () => {
  const input = { ...PASSING, kit: { required: true, verdict: 'pass' as const, reason: '3 rules pass' } }
  assert.equal(itemOf(input, 'Constitution')?.verdict, 'PASS')
  assert.equal(assessReadiness(input).verdict, 'READY')
})

test('a required, failing constitution is NOT READY', () => {
  const input = { ...PASSING, kit: { required: true, verdict: 'failing' as const, reason: 'new violations' } }
  assert.equal(itemOf(input, 'Constitution')?.verdict, 'FAIL')
  assert.equal(assessReadiness(input).verdict, 'NOT READY')
})

test('a required but unavailable constitution is UNKNOWN, never READY', () => {
  const input = { ...PASSING, kit: { required: true, verdict: 'unavailable' as const, reason: 'kit missing' } }
  assert.equal(itemOf(input, 'Constitution')?.verdict, 'UNKNOWN')
  assert.equal(assessReadiness(input).verdict, 'UNKNOWN')
})

test('a project that requires a constitution is detected from project.yml without the kit', () => {
  assert.equal(profileRequiresConstitution('schemaVersion: 1\nconstitution:\n  required: true\n'), true)
  assert.equal(profileRequiresConstitution('constitution:\n  required: false\n'), false)
  assert.equal(profileRequiresConstitution('schemaVersion: 1\nname: x\n'), false)
  // `required` under another key is not the constitution's.
  assert.equal(profileRequiresConstitution('verification:\n  required: true\n'), false)
})

test('with no kit context, an advisory project is not-required and a required one is unavailable', () => {
  assert.equal(kitVerdictFor(null, 'kit missing', false).verdict, 'not-required')
  assert.equal(kitVerdictFor(null, 'kit missing', true).verdict, 'unavailable')
})
