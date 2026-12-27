import { expect, test } from 'claude-code/testing'

function commandInput(command: string) {
  return {
    command,
    args: '',
    origin: { kind: 'plugin', name: 'dependency-radar' },
    presentation: { isFullscreen: false, columns: 80 },
  } as const
}

// An empty workspace: no stored values, no files, git and shell commands print nothing.
function stubEngine(
  on: Parameters<Parameters<typeof test>[1]>[1],
  overrides: {
    fsRead?: (path: string) => { value: string }
    uiToast?: (e: unknown) => { value: undefined }
  } = {},
): void {
  const missing = (): never => {
    throw new Error('ENOENT: no such file')
  }
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('fs.read', (_$, e) =>
    overrides.fsRead ? overrides.fsRead((e as { path: string }).path) : missing(),
  )
  on('fs.stat', missing)
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 0 } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_$, e) => (overrides.uiToast ? overrides.uiToast(e) : { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

test('/radar answers with text when run with no arguments', async ($, on) => {
  stubEngine(on)
  const answer = await $.command.run(commandInput('radar'))
  expect(typeof answer.text).toBe('string')
  expect(answer.text.length).toBeGreaterThan(0)
})

test('dependency-radar lets a harmless Bash call through', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }))
  const outcome = await $.tool.call({ tool: 'Bash', command: 'ls' }).then(
    () => 'allowed',
    () => 'denied',
  )
  expect(outcome).toBe('allowed')
})

test('dependency-radar warns when a Gemfile edit introduces a major Rails version bump', async ($, on) => {
  let current = "gem 'rails', '~> 7.2.0'\n"
  const toasts: string[] = []
  stubEngine(on, {
    fsRead: (path) => {
      if (path === 'Gemfile' || path.endsWith('/Gemfile')) return { value: current }
      throw new Error('ENOENT')
    },
    uiToast: (e) => {
      toasts.push(JSON.stringify(e))
      return { value: undefined }
    },
  })
  on('tool.call', () => {
    current = "gem 'rails', '~> 8.0.1'\n"
    return { result: 'ok' }
  })

  await $.tool.call({
    tool: 'Edit',
    file_path: 'Gemfile',
    old_string: "gem 'rails', '~> 7.2.0'",
    new_string: "gem 'rails', '~> 8.0.1'",
  })
  expect(toasts.some((msg) => msg.includes('major change to rails'))).toBe(true)
})

test('dependency-radar warns and lets the edit in when its own check crashes', async ($, on) => {
  stubEngine(on)
  // A test hook that throws is skipped, so the state write is refused to make the mod's own call fail.
  on('state.set', () => ({ deny: 'simulated crash' }))
  on('tool.call', () => ({ result: 'ok' }))
  const res = await $.tool.call({
    tool: 'Edit',
    file_path: 'package.json',
    old_string: 'a',
    new_string: 'b',
  })
  expect((res as { deny?: string }).deny).toBeUndefined()
  expect(JSON.stringify((res as { context?: unknown }).context ?? [])).toContain(
    'dependency-radar: ',
  )
})
