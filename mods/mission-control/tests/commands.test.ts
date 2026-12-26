import { expect, test } from 'claude-code/testing'

function commandInput(command: string) {
  return {
    command,
    args: '',
    origin: { kind: 'plugin', name: 'mission-control' },
    presentation: { isFullscreen: false, columns: 80 },
  } as const
}

// An empty workspace: no stored values, no files, git and shell commands print nothing.
function stubEngine(on: Parameters<Parameters<typeof test>[1]>[1]): void {
  const missing = (): never => {
    throw new Error('ENOENT: no such file')
  }
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('fs.read', missing)
  on('fs.stat', missing)
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 0 } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

test('/subagents answers with text when run with no arguments', async ($, on) => {
  stubEngine(on)
  const answer = await $.command.run(commandInput('subagents'))
  expect(typeof answer.text).toBe('string')
  expect(answer.text.length).toBeGreaterThan(0)
})

test('mission-control lets a harmless Bash call through', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }))
  const outcome = await $.tool.call({ tool: 'Bash', command: 'ls' }).then(
    () => 'allowed',
    () => 'denied',
  )
  expect(outcome).toBe('allowed')
})

test('/subagents off is remembered, and an unknown word says how to use it', async ($, on) => {
  const saved: unknown[] = []
  on('store.set', (_$, e) => {
    saved.push([e.key, e.value])
    return { value: undefined }
  })
  const off = await $.command.run({ ...commandInput('subagents'), args: 'off' })
  expect(off.text).toContain('no longer opens by itself')
  expect(saved).toEqual([['open', 'off']])
  const usage = await $.command.run({ ...commandInput('subagents'), args: 'nope' })
  expect(usage.text).toContain('Usage')
})
