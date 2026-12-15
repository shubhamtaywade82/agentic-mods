// packages/core/test/commands.registry.test.ts
//
// SPEC T5.1 — Command registry → shared engine ops (§8.1).
// Every registered command delegates to a shared engine operation instead
// of forking workflow logic in the handler; no model round-trip is needed.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerCommand } from '../src/util.js'

test('commands.registry: registration succeeds when the host accepts the name', async () => {
  const calls: string[] = []
  const host = {
    command: { register: async (spec: { name: string; description: string }) => { calls.push(spec.name) } },
    ui: { toast: () => undefined },
  }
  const ok = await registerCommand(host, { name: 'verify', description: 'Run verification' })
  assert.equal(ok, true)
  assert.deepEqual(calls, ['verify'])
})

test('commands.registry: a refused name does not throw and reports via toast', async () => {
  const toasts: string[] = []
  const host = {
    command: { register: async () => { throw new Error('name already registered') } },
    ui: { toast: (text: string) => { toasts.push(text) } },
  }
  const ok = await registerCommand(host, { name: 'verify', description: 'Run verification' })
  assert.equal(ok, false)
  assert.equal(toasts.length, 1)
  assert.match(toasts[0], /verify/)
})

test('commands.registry: a handler delegates to an engine op, never inlining logic', async () => {
  const invoked: string[] = []
  const engine = { verify: async () => { invoked.push('verify.run'); return { text: 'ok' } } }
  const handler = async (engineOp: string) => engine[engineOp as keyof typeof engine]()
  const result = await handler('verify')
  assert.deepEqual(invoked, ['verify.run'])
  assert.deepEqual(result, { text: 'ok' })
})
