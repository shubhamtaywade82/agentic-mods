import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'mission-control',
  component: 'Pane',
  requestId: 'mission-control',
  props: {
    title: 'Agents',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

/** What Claude Code answers beneath the mod: an empty store, no files, room for the pane. */
function stubEngine(on: On): { opened: unknown[] } {
  const opened: unknown[] = []
  on('store.get', () => ({ value: undefined }))
  on('fs.read', () => ({ deny: 'ENOENT: no such file' }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.spawn', () => ({ agentId: 'a1', model: 'sonnet' }))
  on('ui.open', (_$, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  return { opened }
}

const spawn = { prompt: 'p', description: 'List files in src', subagentType: 'Explore' } as never
const start = { text: 'fix the login bug', turnId: 't1' } as never
const complete = {
  turnId: 't1',
  reason: 'answer',
  answer: '',
  durationMs: 0,
  isAborted: false,
} as never

test('the pane nests a subagent and its call under main on every surface', async ($, on) => {
  mock.clock(on)
  stubEngine(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.turn.start(start)
  await $.agent.spawn(spawn)
  await $.tool.call({ tool: 'Read', file_path: 'src/add.js', agentId: 'a1' } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const row of [
      /Mission control/,
      /● main: fix the login bug/,
      /└─ ● Explore: List files in src/,
      /└─ ✓ Read: src\/add\.js/,
      /1 files · 0 changed/,
    ])
      expect(await ui.find({ type: 'Text', text: row })).toBeDefined()
    await ui.unmount()
  }
})

test('the pane says how to start when nothing has run', async ($) => {
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Nothing is running/ }))?.text).toContain('Nothing')
  await ui.unmount()
})

test('a call is drawn while it runs, its time ticks, and the clock then rests', async ($, on) => {
  const clock = mock.clock(on)
  stubEngine(on)
  let finish = (): void => undefined
  on(
    'tool.call',
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ result: 'ok' })
      }) as never,
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.turn.start(start)
  const call = $.tool.call({ tool: 'Edit', file_path: 'docs/a.md' } as never)
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /● Edit: docs\/a\.md/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /editing now/ })).toBeDefined()

  await clock.advance(4000)
  expect(await ui.find({ type: 'Text', text: /^4s$/ })).toBeDefined()

  finish()
  await call
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /✓ Edit: docs\/a\.md/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^changed$/ })).toBeDefined()

  await $.turn.complete(complete)
  await clock.advance(60_000)
  expect(await ui.find({ type: 'Text', text: /✓ main/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^\d+s$/ })).toBeUndefined()
  await ui.unmount()
})

test('the pane opens by itself once, at the first tool call, without focus', async ($, on) => {
  const clock = mock.clock(on)
  const { opened } = stubEngine(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.turn.start(start)
  await clock.settle()
  expect(opened).toHaveLength(0)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await clock.settle()
  expect(opened).toHaveLength(1)
  expect((opened[0] as { focus?: true }).focus).toBeUndefined()
})

test('a band above the prompt shows while a subagent runs', async ($, on) => {
  mock.clock(on)
  stubEngine(on)
  await $.agent.spawn(spawn)

  const ui = await $.ui.mount({
    plugin: 'mission-control',
    component: 'AbovePrompt',
    surface: 'terminal',
    props: { hasSurvey: false, isCollapsed: false },
  } as never)
  expect((await ui.find({ type: 'Text', text: /1\/1 agents/ }))?.text).toContain('1/1 agents')
  await ui.unmount()
})

test('a subagent whose report was lost is closed as the engine lists it', async ($, on) => {
  const clock = mock.clock(on)
  stubEngine(on)
  let status = 'running'
  on('agent.list', () => ({ value: [{ id: 'a1', status }] }) as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await $.turn.start(start)
  await $.agent.spawn(spawn)
  await $.turn.complete(complete)
  await clock.advance(600_000)
  expect(await ui.find({ type: 'Text', text: /● Explore: List files/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^10m 00s$/ })).toBeDefined()

  status = 'failed'
  await clock.advance(1000)
  expect(await ui.find({ type: 'Text', text: /✗ Explore: List files/ })).toBeDefined()
  await ui.unmount()
})

test('a token in a command is not drawn', async ($, on) => {
  mock.clock(on)
  stubEngine(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.tool.call({ tool: 'Bash', command: `curl ghp_${'a1B2'.repeat(9)}` })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Bash: curl \[redacted\]/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /ghp_/ })).toBeUndefined()
  await ui.unmount()
})
