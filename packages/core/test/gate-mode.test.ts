// The git gate's mode and evidence age are not the repository's to loosen.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resolveCompletionGateMode } from '@agentic-sdlc-kit/contracts'
import { parseConfig } from '../src/config'
import { GATE_MODE } from '../src/kit-policy'

test('the gate mode is the Kit resolver\'s answer for anything a repository can ask', () => {
  for (const repo of [undefined, 'enforce', 'warn', 'observe', 'nonsense']) {
    assert.equal(resolveCompletionGateMode({ repo }).mode, GATE_MODE, String(repo))
  }
})

test('a repository may shorten the evidence age and not lengthen it', () => {
  const longer = parseConfig({ evidence: { maxAgeMinutes: 600 } })
  assert.equal(longer.value.evidence.maxAgeMinutes, 30)
  assert.match(longer.errors.join(), /maxAgeMinutes may only lower/)
  assert.equal(parseConfig({ evidence: { maxAgeMinutes: 5 } }).value.evidence.maxAgeMinutes, 5)
})

test('a repository may tighten a mod mode and never loosen it', () => {
  for (const section of ['firewall', 'architecture', 'contract'] as const) {
    const loosened = parseConfig({ [section]: { mode: 'observe' } })
    assert.equal(loosened.value[section].mode, 'warn', section)
    assert.match(loosened.errors.join('\n'), new RegExp(`${section}\\.mode`), section)
    assert.equal(parseConfig({ [section]: { mode: 'enforce' } }).value[section].mode, 'enforce', section)
    assert.equal(parseConfig({}).value[section].mode, 'warn', section)
  }
})
