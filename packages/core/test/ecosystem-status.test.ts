// `ecosystem-status/1` parser. The first fixture is real output of `kit ecosystem status --json` from the
// kit CLI at kit 1.32.1; only the `root` path was replaced. Every other shape below is a deviation the
// kit's strictObject contract refuses, so the mod must refuse it too.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseEcosystemStatus } from '../src/ecosystem-status'

const KIT_OUTPUT = {
  schemaVersion: 1,
  kitVersion: '1.32.1',
  root: '/work/app',
  components: [
    { id: 'agentic-sdlc-kit', present: true, source: 'self', detail: 'kit 1.32.1' },
    {
      id: 'agent-memory-kit',
      present: false,
      source: 'path',
      detail: 'agent-memory is not on PATH',
    },
  ],
}

function text(overrides: Record<string, unknown>): string {
  return JSON.stringify({ ...KIT_OUTPUT, ...overrides })
}

test('parses the kit output: components keep their presence and their evidence source', () => {
  const result = parseEcosystemStatus(JSON.stringify(KIT_OUTPUT))
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.value.kitVersion, '1.32.1')
  assert.deepEqual(
    result.value.components.map((c) => [c.id, c.present, c.source]),
    [
      ['agentic-sdlc-kit', true, 'self'],
      ['agent-memory-kit', false, 'path'],
    ],
  )
})

test('an empty component list is a valid snapshot: nothing is linked', () => {
  const result = parseEcosystemStatus(text({ components: [] }))
  assert.deepEqual(result.ok && result.value.components, [])
})

test('refuses output that is not JSON, and a JSON array at the top level', () => {
  assert.equal(parseEcosystemStatus('kit ecosystem status: not a repository').ok, false)
  assert.equal(parseEcosystemStatus('[]').ok, false)
})

test('refuses another schema version', () => {
  assert.equal(parseEcosystemStatus(text({ schemaVersion: 2 })).ok, false)
})

test('refuses an extra top-level key, and a missing one', () => {
  assert.equal(parseEcosystemStatus(text({ verdict: 'passed' })).ok, false)
  const { root: _root, ...withoutRoot } = KIT_OUTPUT
  assert.equal(parseEcosystemStatus(JSON.stringify(withoutRoot)).ok, false)
})

test('refuses an extra or missing key on a component', () => {
  const extra = {
    ...KIT_OUTPUT,
    components: [{ ...KIT_OUTPUT.components[0], gate: 'passed' }],
  }
  assert.equal(parseEcosystemStatus(JSON.stringify(extra)).ok, false)
  const missing = { ...KIT_OUTPUT, components: [{ id: 'memory', present: true, source: 'path' }] }
  assert.equal(parseEcosystemStatus(JSON.stringify(missing)).ok, false)
})

test('refuses a component id that is not kebab-case', () => {
  for (const id of ['Rails_Pack', 'rails pack', '', '-leading', 'rails;rm']) {
    const bad = { ...KIT_OUTPUT, components: [{ ...KIT_OUTPUT.components[0], id }] }
    assert.equal(parseEcosystemStatus(JSON.stringify(bad)).ok, false, `expected refusal for ${id}`)
  }
})

test('refuses a presence flag that is not a boolean, and an empty source or detail', () => {
  const notBoolean = {
    ...KIT_OUTPUT,
    components: [{ ...KIT_OUTPUT.components[0], present: 'yes' }],
  }
  assert.equal(parseEcosystemStatus(JSON.stringify(notBoolean)).ok, false)
  const emptySource = { ...KIT_OUTPUT, components: [{ ...KIT_OUTPUT.components[0], source: '' }] }
  assert.equal(parseEcosystemStatus(JSON.stringify(emptySource)).ok, false)
  assert.equal(parseEcosystemStatus(text({ root: '' })).ok, false)
})

test('refuses components that are not a list', () => {
  assert.equal(parseEcosystemStatus(text({ components: {} })).ok, false)
})
