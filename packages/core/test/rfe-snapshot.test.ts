// The RFE impact snapshot the Agentic SDLC Kit writes: strict parsing, newest-run choice,
// freshness against the checkout, and when the pane may open itself. Offline; no file access.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  editedAfterSnapshot,
  isRfeToolCall,
  newestSnapshot,
  parseImpactSnapshot,
  parseRfeMode,
  profileEnablesRfe,
  snapshotFreshness,
  type ImpactSnapshot,
} from '../src/rfe-snapshot'

const PAYLOAD = {
  provenance: {
    repository: '/work/shop',
    revision: 'abc1234+dirty.deadbeef',
    dirty: true,
    dirtyHash: 'deadbeef',
    generatedAt: '2026-12-05T10:00:00.000Z',
    stale: false,
    sources: ['rails-flow-explorer'],
  },
  changedFiles: ['app/services/charge.rb'],
  matchedSymbols: [
    { id: 'service:Charge', kind: 'service', label: 'Charge', file: 'app/services/charge.rb' },
  ],
  invocationCallers: {
    direct: [
      {
        id: 'controller:Orders',
        kind: 'controller',
        label: 'OrdersController',
        confidence: 'inferred',
      },
    ],
    transitive: [],
  },
  dataDependencies: [
    {
      id: 'model:Invoice',
      kind: 'model',
      label: 'Invoice',
      relation: 'writes',
      confidence: 'explicit',
    },
  ],
  relatedTests: [{ id: 'test:charge_spec', kind: 'test', label: 'spec/services/charge_spec.rb' }],
  unverifiedRisks: ['Dynamic dispatch cannot be verified by static extraction alone.'],
}

function snapshot(overrides: Partial<ImpactSnapshot['provenance']> = {}): ImpactSnapshot {
  const parsed = parseImpactSnapshot(JSON.stringify(PAYLOAD))
  assert.ok(parsed.ok)
  return { ...parsed.value, provenance: { ...parsed.value.provenance, ...overrides } }
}

test('parses a kit impact snapshot', () => {
  const parsed = parseImpactSnapshot(JSON.stringify(PAYLOAD))
  assert.ok(parsed.ok)
  assert.equal(parsed.value.matchedSymbols[0]?.label, 'Charge')
  assert.equal(parsed.value.invocationCallers.direct[0]?.confidence, 'inferred')
})

test('refuses malformed input instead of repairing it', () => {
  for (const text of [
    'not json',
    '[]',
    JSON.stringify({ ...PAYLOAD, changedFiles: 'app/a.rb' }),
    JSON.stringify({ ...PAYLOAD, provenance: { ...PAYLOAD.provenance, generatedAt: 5 } }),
    JSON.stringify({ ...PAYLOAD, invocationCallers: { direct: [{ id: 'x' }], transitive: [] } }),
    JSON.stringify({
      ...PAYLOAD,
      dataDependencies: [{ ...PAYLOAD.dataDependencies[0], confidence: 'certain' }],
    }),
  ]) {
    assert.equal(parseImpactSnapshot(text).ok, false, text)
  }
})

test('bounds a large snapshot so the pane stays small', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({
    id: `s${i}`,
    kind: 'service',
    label: `S${i}`,
  }))
  const parsed = parseImpactSnapshot(JSON.stringify({ ...PAYLOAD, matchedSymbols: many }))
  assert.ok(parsed.ok)
  assert.equal(parsed.value.matchedSymbols.length, 50)
  assert.equal(parsed.value.omitted, 450)
})

test('picks the snapshot generated last', () => {
  const older = {
    runId: 'FEAT-001',
    snapshot: snapshot({ generatedAt: '2026-12-04T10:00:00.000Z' }),
  }
  const newer = {
    runId: 'FEAT-002',
    snapshot: snapshot({ generatedAt: '2026-12-05T10:00:00.000Z' }),
  }
  assert.equal(newestSnapshot([older, newer])?.runId, 'FEAT-002')
  assert.equal(newestSnapshot([newer, older])?.runId, 'FEAT-002')
  assert.equal(newestSnapshot([]), null)
})

test('freshness: a snapshot describes the checkout only while the commit and its files are unchanged', () => {
  const built = snapshot() // revision abc1234+dirty.deadbeef, generated 2026-12-05T10:00:00Z
  assert.equal(
    snapshotFreshness(built, { commit: 'abc1234def5678', editedSince: [] }).state,
    'current',
  )
  assert.equal(
    snapshotFreshness(built, { commit: 'ffff9990000000', editedSince: [] }).state,
    'changed',
  )
  assert.equal(snapshotFreshness(built, { commit: null, editedSince: [] }).state, 'unknown')
  const edited = snapshotFreshness(built, {
    commit: 'abc1234def5678',
    editedSince: ['app/services/charge.rb'],
  })
  assert.equal(edited.state, 'changed')
  assert.match(edited.reason, /charge\.rb/)
  const stale = snapshotFreshness(snapshot({ stale: true }), {
    commit: 'abc1234def5678',
    editedSince: [],
  })
  assert.equal(stale.state, 'stale')
})

test('lists the files edited after the snapshot was generated', () => {
  const built = snapshot()
  const after = Date.parse('2026-12-05T10:00:00.000Z')
  const mtimes = { 'app/services/charge.rb': after + 5_000, 'app/models/old.rb': after - 5_000 }
  assert.deepEqual(editedAfterSnapshot(built, mtimes), ['app/services/charge.rb'])
  assert.deepEqual(editedAfterSnapshot(built, {}), [])
})

test('the profile enables RFE only through an explicit codeIntelligence provider', () => {
  const on = 'name: shop\ncodeIntelligence:\n  provider: rails-flow-explorer\n  failOpen: true\n'
  assert.equal(profileEnablesRfe(on), true)
  assert.equal(profileEnablesRfe('codeIntelligence:\n  provider: none\n'), false)
  assert.equal(profileEnablesRfe('name: shop\nstack:\n  - ruby-rails\n'), false)
  assert.equal(profileEnablesRfe('  provider: rails-flow-explorer\n'), false)
  assert.equal(profileEnablesRfe('codeIntelligence:\n  provider: rails-flow-explorer # on\n'), true)
})

test('recognises rfe tool calls by their MCP name, from any server alias', () => {
  assert.equal(isRfeToolCall('mcp__rails-flow-explorer__rfe_search_feature'), true)
  assert.equal(isRfeToolCall('mcp__rfe__rfe_get_changed_impact'), true)
  assert.equal(isRfeToolCall('mcp__rfe__rfe_get_changed_impact_extra'), false)
  assert.equal(isRfeToolCall('mcp__github__get_file_contents'), false)
  assert.equal(isRfeToolCall('Bash'), false)
})

test('recognises the kit code-intelligence calls that answer from rfe-mcp, but not kit_code_health', () => {
  assert.equal(isRfeToolCall('mcp__agentic-sdlc-kit__kit_code_context'), true)
  assert.equal(isRfeToolCall('mcp__agentic-sdlc-kit__kit_code_changed_impact'), true)
  assert.equal(isRfeToolCall('mcp__agentic-sdlc-kit__kit_code_health'), false)
  assert.equal(isRfeToolCall('mcp__agentic-sdlc-kit__kit_next'), false)
  assert.equal(isRfeToolCall('mcp__agentic-sdlc-kit__kit_external_call'), false)
})

test('the pane mode defaults to auto and accepts only auto, manual or off', () => {
  assert.equal(parseRfeMode(undefined), 'auto')
  assert.equal(parseRfeMode('manual'), 'manual')
  assert.equal(parseRfeMode(' OFF '), 'off')
  assert.equal(parseRfeMode('sometimes'), null)
})
