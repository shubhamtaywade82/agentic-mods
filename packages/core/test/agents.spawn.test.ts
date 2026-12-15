// packages/core/test/agents.spawn.test.ts
//
// SPEC T3.2 — agent.spawn integration: role/model/ownership at birth.
// Every subagent is born with a contract-bound ownership (RP-07):
// binding fails closed when no role can be determined, and roles that
// never write product code (§15.1) cannot claim owned paths.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bindSpawnContract, spawnAgent, type AgentNode } from '../src/coordination.js'

test('agents.spawn: explicit role, model and owned paths bind', () => {
  const r = bindSpawnContract({
    role: 'implementer',
    model: 'claude-sonnet',
    ownedPaths: ['app/models/user.rb'],
  })
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal(r.contract.role, 'implementer')
  assert.equal(r.contract.model, 'claude-sonnet')
  assert.deepEqual(r.contract.ownedPaths, ['app/models/user.rb'])
})

test('agents.spawn: role inferred from subagentType, model defaulted by role', () => {
  const r = bindSpawnContract({ subagentType: 'implementer' })
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal(r.contract.role, 'implementer')
  assert.ok(r.contract.model.length > 0)
})

test('agents.spawn: unknown subagentType with no role fails closed', () => {
  const r = bindSpawnContract({ subagentType: 'mystery-agent' })
  assert.equal(r.ok, false)
})

test('agents.spawn: orchestrator cannot claim owned paths (§15.1)', () => {
  const r = bindSpawnContract({ role: 'orchestrator', ownedPaths: ['src/index.ts'] })
  assert.equal(r.ok, false)
})

test('agents.spawn: read-only analyst cannot claim owned paths', () => {
  const r = bindSpawnContract({ role: 'repository_analyst', ownedPaths: ['src/index.ts'] })
  assert.equal(r.ok, false)
})

test('agents.spawn: spawnAgent stamps the contract onto the node', () => {
  const r = bindSpawnContract({ role: 'test_engineer', ownedPaths: ['test/a.test.ts'] })
  assert.equal(r.ok, true)
  if (!r.ok) return
  const nodes = spawnAgent(new Map<string, AgentNode>(), {
    id: 'a1',
    parentId: null,
    subagentType: 'test_engineer',
    description: 'write tests',
    at: 1000,
    contract: r.contract,
  })
  const node = nodes.get('a1')
  assert.equal(node?.role, 'test_engineer')
  assert.deepEqual(node?.ownedPaths, ['test/a.test.ts'])
  assert.ok((node?.model ?? '').length > 0)
})
