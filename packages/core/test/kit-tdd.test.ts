// The TDD write gate belongs to the Kit (ADR-ECO-003, Kit ADR-0051). The bridge (src/kit-tdd.ts)
// re-exports the Kit's gate, and tdd-conductor takes the gate from the bridge. The local copy in
// src/tdd.ts was removed with it (agentic-mods #29); the differential that proved the Kit's gate
// and the local copy agreed is retired with the copy. What remains pins the bridge itself and the
// fact that tdd-conductor consumes it.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import * as kitGate from '@agentic-sdlc-kit/core/tdd-gate'
import { TDD_GATE_EVENTS, TDD_GATE_PHASES } from '@agentic-sdlc-kit/contracts/tdd-gate'
import * as bridge from '../src/kit-tdd'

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
  assert.deepEqual([...TDD_GATE_PHASES], ['idle', 'red', 'green', 'refactor', 'complete'])
  assert.deepEqual([...TDD_GATE_EVENTS], [
    'red-verified',
    'red-rejected',
    'green-verified',
    'green-rejected',
    'refactor',
    'complete',
    'exception',
  ])
})

test('the Kit gate fails closed on an unknown event', () => {
  const unknownEvent = bridge.nextTddGatePhase('green', 'skip-ahead' as never)
  assert.equal(unknownEvent.ok, false)
})

test('tdd-conductor takes the gate from the Kit bridge, not a local copy', () => {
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

// Kit ADR-0052: the write verdict. It is looked up on the Kit gate entry, so it is the Kit's own
// function when the installed Kit ships it, and absent (the previous rule applies) when it does not.
test('kitTddWriteVerdict is the Kit function when the Kit ships it, and null otherwise', () => {
  const shipped = (kitGate as Record<string, unknown>)['tddWriteVerdict']
  if (typeof shipped === 'function') assert.equal(bridge.kitTddWriteVerdict, shipped)
  else assert.equal(bridge.kitTddWriteVerdict, null)
})

test('with a Kit that ships the verdict, an idle write is advised and lockdown denies', () => {
  const verdict = bridge.kitTddWriteVerdict
  if (verdict === null) return
  assert.equal(verdict('idle', { strictness: 'advisory', governedRunActive: false }).verdict, 'advise')
  assert.equal(verdict('idle', { strictness: 'lockdown', governedRunActive: false }).verdict, 'deny')
  assert.equal(verdict('idle', { strictness: 'advisory', governedRunActive: true }).verdict, 'deny')
  assert.equal(verdict('red', { strictness: 'lockdown', governedRunActive: true }).verdict, 'allow')
})

test('strictness defaults to enforced when neither the Kit nor tdd.json sets it', () => {
  for (const value of [undefined, 'advisory', 'relaxed', 3, null, 'enforced']) {
    assert.equal(bridge.legacyStrictness(value), 'enforced')
  }
})

test('tdd.json may tighten the gate and never loosen it', () => {
  assert.equal(bridge.legacyStrictness('lockdown'), 'lockdown')
  assert.equal(bridge.legacyStrictness('advisory'), 'enforced')
  assert.equal(bridge.hostStrictnessOf('lockdown'), 'lockdown')
  assert.equal(bridge.hostStrictnessOf('advisory'), 'advisory')
  for (const value of [undefined, 'relaxed', 3, null]) {
    assert.equal(bridge.hostStrictnessOf(value), undefined)
  }
})

test('kit tdd-gate status is asked with the host strictness only when there is one', () => {
  assert.deepEqual(bridge.kitTddGateArgv(), ['kit', 'tdd-gate', 'status', '--json'])
  assert.deepEqual(bridge.kitTddGateArgv('lockdown'), [
    'kit',
    'tdd-gate',
    'status',
    '--json',
    '--host-strictness',
    'lockdown',
  ])
  assert.equal(bridge.KIT_TDD_GATE_MIN_VERSION, '2.15.0')
})

const statusJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    projectRoot: '/repo',
    strictness: { mode: 'lockdown', source: 'task', ignored: [] },
    governedRunActive: true,
    activeRuns: ['FEAT-1'],
    unreadableRuns: [],
    ...over,
  })

test('a schemaVersion-1 status answer is read as the Kit gave it', () => {
  assert.deepEqual(bridge.parseGateStatus(0, `${statusJson()}\n`), {
    ok: true,
    mode: 'lockdown',
    source: 'task',
    ignored: [],
    governedRunActive: true,
  })
})

test('a status answer that is not schemaVersion-1 JSON is failing, never a looser source', () => {
  const failing: Array<[number, string]> = [
    [0, 'kit: command not found'],
    [0, statusJson({ schemaVersion: 2 })],
    [1, statusJson()],
    [0, statusJson({ strictness: { mode: 'relaxed', source: 'x', ignored: [] } })],
    [0, statusJson({ governedRunActive: 'yes' })],
    [0, '[]'],
  ]
  for (const [exit, out] of failing) assert.equal(bridge.parseGateStatus(exit, out).ok, false)
})

test('the Kit error JSON is quoted as the reason', () => {
  const error = JSON.stringify({
    schemaVersion: 1,
    error: { message: 'strictness: relaxed is invalid' },
  })
  const result = bridge.parseGateStatus(1, error)
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.reason, /strictness: relaxed is invalid/)
})

test('ignored requests are listed as text', () => {
  const ignored = [{ layer: 'task', requested: 'advisory' }, 'repo asked for advisory']
  const result = bridge.parseGateStatus(
    0,
    statusJson({ strictness: { mode: 'enforced', source: 'default', ignored } }),
  )
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.ignored.length, 2)
})

// The Kit default is enforced where the mod used to default to advisory; that is invisible only
// because the Kit's verdict treats the two the same. This pins it for every phase.
test('advisory and enforced give the same write verdict for every phase', () => {
  const verdict = bridge.kitTddWriteVerdict
  if (verdict === null) return
  for (const phase of ['idle', 'red', 'green', 'refactor', 'complete'] as const) {
    for (const governedRunActive of [false, true]) {
      assert.deepEqual(
        verdict(phase, { strictness: 'enforced', governedRunActive }),
        verdict(phase, { strictness: 'advisory', governedRunActive }),
      )
    }
  }
})

test('the feature-runs directory follows the Kit state root', () => {
  assert.equal(bridge.featureRunsDirFor(null), '.ai-kit/state/feature-runs')
  const at = (stateRoot: string) =>
    bridge.featureRunsDirFor({ projectRoot: '/repo', stateRoot, projectId: 'p', source: 'default' })
  assert.equal(at('/repo/.ai-kit'), '.ai-kit/state/feature-runs')
  assert.equal(at('/repo'), 'state/feature-runs')
  assert.equal(at('/var/kit/p-1'), '/var/kit/p-1/state/feature-runs')
})

test('a run is active while a task is unfinished; unreadable content counts as active', () => {
  const run = (phases: string[]) =>
    JSON.stringify({ tasks: Object.fromEntries(phases.map((phase, i) => [`T${i}`, { phase }])) })
  assert.equal(bridge.featureRunIsActive(run(['completed', 'completed'])), false)
  assert.equal(bridge.featureRunIsActive(run(['completed', 'green'])), true)
  assert.equal(bridge.featureRunIsActive('not json'), true)
  assert.equal(bridge.featureRunIsActive('{}'), true)
})
