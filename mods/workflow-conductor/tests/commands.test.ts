import { expect, test } from 'claude-code/testing'

function commandInput(command: string) {
  return {
    command,
    args: '',
    origin: { kind: 'plugin', name: 'workflow-conductor' },
    presentation: { isFullscreen: false, columns: 80 },
  } as const
}

// An empty workspace: no stored values, no files, git and shell commands print nothing.
function stubEngine(
  on: Parameters<Parameters<typeof test>[1]>[1],
  processRun?: (argv: readonly string[]) => { value: { stdout: string; stderr: string; exitCode: number } },
): void {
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
  on('process.run', (_$, e) =>
    processRun
      ? processRun((e as { command?: string; args?: string[]; argv?: string[] }).argv ?? [(e as { command?: string }).command ?? '', ...((e as { args?: string[] }).args ?? [])])
      : { value: { stdout: '', stderr: '', exitCode: 0 } },
  )
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

test('/decision answers with text when run with no arguments', async ($, on) => {
  stubEngine(on)
  const answer = await $.command.run(commandInput('decision'))
  expect(typeof answer.text).toBe('string')
  expect(answer.text.length).toBeGreaterThan(0)
})

test('/record answers with text when run with no arguments', async ($, on) => {
  stubEngine(on)
  const answer = await $.command.run(commandInput('record'))
  expect(typeof answer.text).toBe('string')
  expect(answer.text.length).toBeGreaterThan(0)
})

test('/workflow answers with text when run with no arguments', async ($, on) => {
  stubEngine(on)
  const answer = await $.command.run(commandInput('workflow'))
  expect(typeof answer.text).toBe('string')
  expect(answer.text.length).toBeGreaterThan(0)
})

test('workflow-conductor lets a harmless Bash call through', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }))
  const outcome = await $.tool.call({ tool: 'Bash', command: 'ls' }).then(
    () => 'allowed',
    () => 'denied',
  )
  expect(outcome).toBe('allowed')
})

test('/workflow orchestrate renders WorkTask description and ContextLimitation objects', async ($, on) => {
  stubEngine(on, (argv) => {
    if (argv.includes('--version')) return { value: { stdout: '2.17.0\n', stderr: '', exitCode: 0 } }
    return {
      value: {
        stdout: JSON.stringify({
          intent: { primary: { kind: 'fix', confidence: 0.9 }, desiredMaturity: 'verified' },
          context: {
            existingArtifacts: [],
            selectedCapabilities: [],
            limitations: [{ id: 'lim-1', type: 'missing-pack', description: 'No ruby pack', impact: 'minor' }],
          },
          plan: { tasks: [{ id: 'TASK-001', description: 'Fix missing path check' }] },
        }),
        stderr: '',
        exitCode: 0,
      },
    }
  })
  const answer = await $.command.run({
    ...commandInput('workflow'),
    args: 'orchestrate fix missing path',
  })
  expect(answer.text).toContain('No ruby pack (minor)')
  expect(answer.text).not.toContain('[object Object]')
  expect(answer.text).toContain('TASK-001: Fix missing path check')
})
