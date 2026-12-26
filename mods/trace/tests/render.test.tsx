import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'trace',
  component: 'Pane',
  requestId: 'trace',
  props: {
    title: 'Trace',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

test('the trace pane draws the tree with connectors on every surface', async ($, on) => {
  mock.clock(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Read', file_path: 'README.md' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Trace/ }))?.text).toContain('Trace')
    expect((await ui.find({ type: 'Text', text: /└─/ }))?.text).toContain('Read')
    await ui.unmount()
  }
})

test('a call is drawn while it runs, and its time ticks with no event', async ($, on) => {
  const clock = mock.clock(on)
  let finish = (): void => undefined
  on(
    'tool.call',
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ result: 'ok' })
      }) as never,
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const call = $.tool.call({ tool: 'Bash', command: 'npm test' })
  await clock.settle()
  expect((await ui.find({ type: 'Text', text: /● Bash: npm test/ }))?.text).toContain('npm test')

  await clock.advance(3000)
  expect(await ui.find({ type: 'Text', text: /^3s$/ })).toBeDefined()

  finish()
  await call
  await clock.advance(5000)
  expect((await ui.find({ type: 'Text', text: /✓ Bash: npm test/ }))?.text).toContain('npm test')
  expect(await ui.find({ type: 'Text', text: /^3\.0s$/ })).toBeDefined()
  await ui.unmount()
})
