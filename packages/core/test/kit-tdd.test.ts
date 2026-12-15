// The TDD write gate belongs to the Kit (ADR-ECO-003, Kit ADR-0051). The bridge (src/kit-tdd.ts)
// re-exports the Kit's gate, and tdd-conductor takes the gate from the bridge. Until the local
// copy in src/tdd.ts is removed (agentic-mods #29), this differential test proves that the Kit's
// gate and the local copy agree on the whole domain, so switching changes no allow/deny decision.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import * as kitGate from '@agentic-sdlc-kit/core/tdd-gate'
import { TDD_GATE_EVENTS, TDD_GATE_PHASES } from '@agentic-sdlc-kit/contracts/tdd-gate'
import * as bridge from '../src/kit-tdd'
import {
  isTestPath as localIsTestPath,
  nextPhase as localNextPhase,
  productionWriteAllowed as localProductionWriteAllowed,
  type TddEvent,
  type TddPhase,
} from '../src/tdd'

const LOCAL_PHASES: TddPhase[] = ['idle', 'red', 'green', 'refactor', 'complete']
const LOCAL_EVENTS: TddEvent[] = [
  'red-verified',
  'red-rejected',
  'green-verified',
  'green-rejected',
  'refactor',
  'complete',
  'exception',
]

const PATHS = [
  'src/foo.test.ts',
  'src/foo.spec.tsx',
  'pkg/__tests__/foo.ts',
  'test/foo.rb',
  'tests/unit/foo.py',
  'svc/handler_test.go',
  'app/models_test.py',
  'app/test_models.py',
  'C:\\repo\\src\\foo.test.ts',
  'pkg\\__tests__\\foo.ts',
  'src/foo.ts',
  'src/testing.ts',
  'src/contest/foo.ts',
  'lib/attest.rb',
  'app/test_models.rb',
  'svc/handler_test.rs',
  'spec/models/user_spec.rb',
  '/repo/analysis.ipynb',
  '',
]

const CONDUCTOR = join('mods', 'tdd-conductor', 'src', 'register.tsx')

/** The nearest ancestor of the working directory that holds tdd-conductor (tests run bundled). */
function repoRoot(): string {
  let dir = process.cwd()
  for (;;) {
    if (existsSync(join(dir, CONDUCTOR))) return dir
    const parent = dirname(dir)
    if (parent === dir)
      throw new Error('repository root not found: run the tests inside the repository')
    dir = parent
  }
}

test('the bridge re-exports the Kit gate itself, not a copy', () => {
  assert.equal(bridge.nextTddGatePhase, kitGate.nextTddGatePhase)
  assert.equal(bridge.kitIsTestPath, kitGate.isTestPath)
  assert.equal(bridge.kitProductionWriteAllowed, kitGate.productionWriteAllowed)
})

test('the Kit gate vocabulary is the vocabulary tdd-conductor stores and reports', () => {
  assert.deepEqual([...TDD_GATE_PHASES], LOCAL_PHASES)
  assert.deepEqual([...TDD_GATE_EVENTS], LOCAL_EVENTS)
})

test('the Kit transition table matches the local one on every phase and event', () => {
  for (const phase of LOCAL_PHASES) {
    for (const event of LOCAL_EVENTS) {
      assert.deepEqual(
        bridge.nextTddGatePhase(phase, event),
        localNextPhase(phase, event),
        `${phase} + ${event}`,
      )
    }
  }
})

test('the Kit production-write rule matches the local one on every phase', () => {
  for (const phase of LOCAL_PHASES) {
    assert.equal(bridge.kitProductionWriteAllowed(phase), localProductionWriteAllowed(phase), phase)
  }
})

test('the Kit test-path rule matches the local one', () => {
  for (const path of PATHS) {
    assert.equal(bridge.kitIsTestPath(path), localIsTestPath(path), path)
  }
})

test('the Kit gate fails closed where the local one had no answer', () => {
  const unknownEvent = bridge.nextTddGatePhase('green', 'skip-ahead' as TddEvent)
  assert.equal(unknownEvent.ok, false)
  assert.equal(localNextPhase('green', 'skip-ahead' as TddEvent), undefined)
})

test('tdd-conductor takes the gate from the Kit bridge, not the local copy', () => {
  const source = readFileSync(join(repoRoot(), CONDUCTOR), 'utf8')
  const coreImport = /import\s*\{([^}]*)\}\s*from\s*'@agentic-mods\/core'/.exec(source)?.[1] ?? ''
  const names = coreImport.split(',').map((name) => name.trim())
  for (const kit of ['nextTddGatePhase', 'kitIsTestPath', 'kitProductionWriteAllowed']) {
    assert.ok(names.includes(kit), `register.tsx imports ${kit}`)
  }
  for (const local of ['nextPhase', 'isTestPath', 'productionWriteAllowed', 'type TddPhase']) {
    assert.ok(!names.includes(local), `register.tsx no longer imports ${local}`)
  }
})
