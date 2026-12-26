import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const STORY = 'app/models/story.rb'
const PANE = {
  plugin: 'rfe-explorer',
  component: 'Pane',
  requestId: 'rfe-explorer',
  props: {
    title: 'RFE impact',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const IMPACT = {
  provenance: {
    repository: 'r',
    revision: 'aaa1111',
    dirty: false,
    generatedAt: '2026-12-26T20:00:00.000Z',
    stale: false,
  },
  changedFiles: [STORY],
  matchedSymbols: [{ id: 'model:Story', kind: 'model', label: 'Story', file: STORY }],
  invocationCallers: {
    direct: [
      {
        id: 'c',
        kind: 'controller',
        label: 'StoriesController',
        file: 'app/controllers/stories_controller.rb',
        confidence: 'explicit',
      },
    ],
    transitive: [{ id: 'r', kind: 'route', label: 'GET /stories', confidence: 'inferred' }],
  },
  dataDependencies: [],
  relatedTests: [],
  unverifiedRisks: [],
}

type World = { profile: string | null; asked: string[]; opened: unknown[]; release: () => void }

/** What Claude Code answers beneath the mod: a Rails folder, git, and a kit that answers on release. */
function stubEngine(on: On, profile: string | null): World {
  const world: World = { profile, asked: [], opened: [], release: () => undefined }
  const said = (stdout: string) => ({ value: { stdout, stderr: '', exitCode: 0 } })
  const kit = (tool: string, result: unknown) => said(JSON.stringify({ ok: true, tool, result }))
  on('store.get', () => ({ value: undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } }) as never)
  on('fs.read', () => (world.profile === null ? { deny: 'ENOENT' } : { value: world.profile }))
  on('fs.list', () => ({ value: [] }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('tool.call', () => ({ result: 'ok' }))
  on('ui.open', (_$, e) => {
    world.opened.push(e)
    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({
    value:
      world.opened.length === 0
        ? []
        : [
            {
              id: 'rfe-explorer',
              title: 'RFE impact',
              isShown: true,
              isFocused: false,
              isPlaced: true,
            },
          ],
  }))
  on('process.run', ((_$: unknown, e: { argv: readonly string[] }) => {
    const line = e.argv.join(' ')
    if (line === 'kit --version') return said('2.17.0\n')
    if (line === 'git rev-parse HEAD') return said('aaa1111\n')
    if (line.startsWith('git status')) return said('')
    if (line.startsWith('kit code health'))
      return kit('health', { status: 'ok', result: { ok: true } })
    if (!line.startsWith('kit code changed_impact')) return said('')
    world.asked.push(line)
    return new Promise((resolve) => {
      world.release = () => resolve(kit('changed_impact', { status: 'ok', result: IMPACT }))
    })
  }) as never)
  return world
}

const PROFILE = 'name: shop\ncodeIntelligence:\n  provider: rails-flow-explorer\n'
const touch = (tool: 'Read' | 'Edit') => ({ tool, file_path: STORY }) as never

test('the pane follows a file, counts the wait, and draws the answer with its age', async ($, on) => {
  const clock = mock.clock(on)
  const world = stubEngine(on, PROFILE)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.tool.call(touch('Read'))
  await clock.settle()
  expect(world.opened).toHaveLength(1)
  expect((world.opened[0] as { focus?: true }).focus).toBeUndefined()

  await clock.advance(3000)
  expect(world.asked).toHaveLength(1)
  await clock.advance(4000)
  expect(await ui.find({ type: 'Text', text: /checking \d+s/ })).toBeDefined()

  world.release()
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /StoriesController.*\[explicit\]/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /GET \/stories.*\[inferred\]/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /✓ current/ })).toBeDefined()

  await $.tool.call(touch('Edit'))
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /↻ older/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /StoriesController/ })).toBeDefined()
  await ui.unmount()
})

test('the pane names one step while the project has no kit profile', async ($, on) => {
  const clock = mock.clock(on)
  const world = stubEngine(on, null)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.tool.call(touch('Read'))
  await clock.settle()
  await clock.advance(5000)
  expect(await ui.find({ type: 'Text', text: /→ kit init \./ })).toBeDefined()
  expect(world.asked).toHaveLength(0)
  await ui.unmount()
})
