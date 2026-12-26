// The execution tree that the trace and mission-control mods both draw from.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  InMemoryTrace,
  closeNode,
  durationLabel,
  fitNodes,
  openNode,
  renderTree,
  treeLines,
  type TraceNode,
} from '../src/trace.js'

const node = (id: string, kind: TraceNode['kind'], parentId: string | null, at = 0) =>
  ({ id, kind, parentId, label: id, at }) as const

test('InMemoryTrace builds a parent->child tree from parentId', () => {
  const t = new InMemoryTrace()
  const main = t.open({ kind: 'main', label: 'main', parentId: null })
  const a = t.open({ kind: 'agent', label: 'researcher', parentId: main })
  const tool = t.open({ kind: 'tool', label: 'Bash: ls', parentId: a })
  t.close(tool, { status: 'completed' })
  t.close(a, { status: 'completed' })
  const snap = t.snapshot()
  assert.equal(snap.nodes.length, 3)
  assert.equal(snap.edges.length, 2)
  assert.equal(snap.nodes[0]?.id, 'main')
})

test('tool results bubble file touches up to the agent ancestor', () => {
  const t = new InMemoryTrace()
  const main = t.open({ kind: 'main', label: 'main', parentId: null })
  const a = t.open({ kind: 'agent', label: 'dev', parentId: main })
  const tool = t.open({ kind: 'tool', label: 'Write', parentId: a })
  t.touchFile(tool, { path: 'src/a.ts', op: 'write' })
  t.close(tool, { status: 'completed' })
  assert.deepEqual(t.get(a)?.files, [{ path: 'src/a.ts', op: 'write' }])
  assert.equal(t.get(main)?.files.length, 1)
})

test('the store is bounded: oldest leaf dropped past the cap', () => {
  const t = new InMemoryTrace(5)
  const main = t.open({ kind: 'main', label: 'main', parentId: null })
  for (let i = 0; i < 10; i += 1) {
    const id = t.open({ kind: 'tool', label: `t${i}`, parentId: main })
    t.close(id, { status: 'completed' })
  }
  assert.ok(t.snapshot().nodes.length <= 5)
  assert.notEqual(t.get('main'), undefined)
})

test('renderTree produces an indented tree string', () => {
  const t = new InMemoryTrace()
  assert.match(renderTree(t.snapshot()), /empty/)
  const main = t.open({ kind: 'main', label: 'main', parentId: null })
  const a = t.open({ kind: 'agent', label: 'dev', parentId: main })
  t.open({ kind: 'tool', label: 'Read', parentId: a })
  const text = renderTree(t.snapshot())
  for (const label of ['main', 'dev', 'Read']) assert.ok(text.includes(label))
  assert.ok(text.split('\n').length >= 3)
})

test('a finished node stays as it finished', () => {
  let nodes = openNode([], node('t', 'tool', null))
  nodes = closeNode(nodes, 't', { status: 'completed', at: 1500 })
  nodes = closeNode(nodes, 't', { status: 'cancelled', at: 9000 })
  assert.equal(nodes[0]?.status, 'completed')
  assert.equal(nodes[0]?.durationMs, 1500)
})

test('opening a node that is there runs it again in its place', () => {
  let nodes = openNode([], node('main', 'main', null))
  nodes = openNode(nodes, node('a', 'agent', 'main'))
  nodes = openNode(nodes, node('t', 'tool', 'a'))
  nodes = closeNode(nodes, 'a', { status: 'completed', at: 5 })
  nodes = openNode(nodes, node('a', 'agent', 'main', 100))
  assert.deepEqual(
    nodes.map((n) => [n.id, n.status, n.startedAt]),
    [
      ['main', 'running', 0],
      ['a', 'running', 100],
      ['t', 'running', 0],
    ],
  )
})

test('a running node counts up only when told the time', () => {
  const [running] = openNode([], node('t', 'tool', null, 1000))
  assert.ok(running !== undefined)
  assert.equal(durationLabel(running), '')
  assert.equal(durationLabel(running, 1000), '0s')
  assert.equal(durationLabel(running, 13_900), '12s')
  assert.equal(durationLabel(running, 66_000), '1m 05s')
  assert.equal(durationLabel(running, 500), '0s') // a clock that stepped back
  const [done] = closeNode([running], 't', { status: 'completed', at: 3300 })
  assert.ok(done !== undefined)
  assert.equal(durationLabel(done, 99_000), '2.3s')
})

test('a node whose parent is gone is still drawn', () => {
  const nodes = openNode(openNode([], node('main', 'main', null)), node('t', 'tool', 'gone'))
  assert.deepEqual(
    treeLines({ nodes }).map((line) => line.node.id),
    ['main', 't'],
  )
})

test('fitNodes keeps running work and its agents, then the newest', () => {
  let nodes = openNode([], node('main', 'main', null))
  nodes = openNode(nodes, node('a', 'agent', 'main'))
  nodes = openNode(nodes, node('old', 'tool', 'a'))
  for (let i = 0; i < 20; i += 1) {
    nodes = openNode(nodes, node(`t${i}`, 'tool', 'main'))
    nodes = closeNode(nodes, `t${i}`, { status: 'completed', at: i })
  }
  assert.deepEqual(
    fitNodes(nodes, 5).map((n) => n.id),
    ['main', 'a', 'old', 't18', 't19'],
  )
  assert.equal(fitNodes(nodes, 100).length, nodes.length)
})
