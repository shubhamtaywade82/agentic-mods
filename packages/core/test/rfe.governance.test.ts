// packages/core/test/rfe.governance.test.ts
//
// SPEC XT-R3 — RFE MCP governance + stage offer.
// Every rfe_* MCP call goes through the kit policy (mcp-tool route,
// §12.3); read-only stages strip mutation tools via tool.offer (§8.2,
// POL-07) while R0 RFE reads stay offered.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decidePathway,
  decideToolOffer,
  isReadOnlyStage,
} from '../src/pathways.js'

test('rfe.governance: discovery, research and audit are read-only stages', () => {
  assert.equal(isReadOnlyStage('discovery'), true)
  assert.equal(isReadOnlyStage('research'), true)
  assert.equal(isReadOnlyStage('audit'), true)
  assert.equal(isReadOnlyStage('execution'), false)
  assert.equal(isReadOnlyStage('verification'), false)
})

test('rfe.governance: RFE read tools stay offered in read-only stages', () => {
  const direct = decideToolOffer({ stage: 'discovery', tool: 'mcp__rfe__rfe_get_feature_graph' })
  assert.equal(direct.isOffered, true)
  const brokered = decideToolOffer({ stage: 'audit', tool: 'mcp__kit__kit_code_graph' })
  assert.equal(brokered.isOffered, true)
})

test('rfe.governance: rfe_refresh_graph is stripped in read-only stages, offered in execution', () => {
  const tool = 'mcp__rfe__rfe_refresh_graph'
  assert.equal(decideToolOffer({ stage: 'discovery', tool }).isOffered, false)
  assert.equal(decideToolOffer({ stage: 'execution', tool }).isOffered, true)
})

test('rfe.governance: mutation tools around RFE are stripped in read-only stages', () => {
  const tool = 'mcp__filesystem__write_file'
  assert.equal(decideToolOffer({ stage: 'research', tool }).isOffered, false)
  assert.equal(decideToolOffer({ stage: 'execution', tool }).isOffered, true)
})

test('rfe.governance: unknown tools fail closed in read-only stages', () => {
  assert.equal(decideToolOffer({ stage: 'discovery', tool: 'mcp__unknown__thing' }).isOffered, false)
})

test('rfe.governance: the mcp-tool route governs rfe_refresh_graph', () => {
  const d = decidePathway({ route: 'mcp-tool', tool: 'mcp__rfe__rfe_refresh_graph' })
  assert.equal(d.decision, 'block')
  assert.equal(d.policyId, 'POL-02')
})
