import { expect, test } from 'claude-code/testing'

const tddInput = (args: string) =>
  ({
    command: 'tdd-cycle',
    args,
    origin: { kind: 'plugin', name: 'tdd-conductor' },
    presentation: { isFullscreen: false, columns: 80 },
  }) as const

function stubStore(on: Parameters<Parameters<typeof test>[1]>[1], phase: string) {
  on('store.get', (_$, e) => ({
    value: (e as { key: string }).key === 'phase' ? phase : undefined,
  }))
  on('store.set', () => ({ value: undefined }))
}

test('a notebook edit to production code follows the write rule before a failing test exists', async ($, on) => {
  stubStore(on, 'idle')
  stubNoKitRun(on, null)
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  const status = await $.command.run(tddInput('status'))
  const res = (await $.tool
    .call({ tool: 'NotebookEdit', notebook_path: '/repo/analysis.ipynb', new_source: 'x' })
    .catch((r: unknown) => r)) as { deny?: string }
  if ((status.text ?? '').includes('advised, not refused')) expect(res.deny).toBeUndefined()
  else expect(res.deny ?? '').toContain('production code')
})

test('a second exception is appended to the log, not written over the first', async ($, on) => {
  stubStore(on, 'red')
  let log = ''
  on('fs.read', () => {
    if (log === '') throw new Error('ENOENT')
    return { value: log }
  })
  on('fs.write', (_$, e) => {
    log = String((e as { text?: unknown }).text)
    return { value: undefined }
  })
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  await $.command.run(tddInput('exception spike for the parser'))
  await $.command.run(tddInput('exception hotfix for prod'))
  expect(log).toContain('spike for the parser')
  expect(log).toContain('hotfix for prod')
})

test('a green run during refactor verifies the refactor', async ($, on) => {
  let phase = 'refactor'
  on('store.get', (_$, e) => ({
    value: (e as { key: string }).key === 'phase' ? phase : undefined,
  }))
  on('store.set', (_$, e) => {
    const { key, value } = e as { key: string; value: unknown }
    if (key === 'phase') phase = String(value)
    return { value: undefined }
  })
  on('fs.read', () => ({ value: '{"command": ["npx", "vitest", "run"]}' }))
  on('process.run', () => ({ value: { stdout: 'ok', stderr: '', exitCode: 0 } }))

  const answer = await $.command.run(tddInput('green src/a.test.ts'))
  expect(answer.text).toContain('REFACTOR verified')
  expect(phase).toBe('refactor')
})

// Kit ADR-0052. With a Kit that ships tddWriteVerdict, a production write with no cycle in
// progress is advised (a toast, the write proceeds); with an older Kit it is refused as before.
// Lockdown in .agentic-mods/tdd.json refuses it either way. `/tdd-cycle status` says which rule
// this build enforces, so the test checks the rule the conductor reports.

function stubNoKitRun(on: Parameters<Parameters<typeof test>[1]>[1], tddJson: string | null) {
  on('fs.read', () => {
    if (tddJson === null) throw new Error('ENOENT')
    return { value: tddJson }
  })
  on('fs.list', () => {
    throw new Error('ENOENT')
  })
  on('process.run', () => ({ value: { stdout: '', stderr: 'kit: not found', exitCode: 127 } }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
}

test('an idle production write is advised with a verdict-capable Kit, refused otherwise', async ($, on) => {
  stubStore(on, 'idle')
  stubNoKitRun(on, null)
  const toasts: string[] = []
  on('ui.toast', (_$, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('tool.call', () => ({ result: 'ok' }))
  const status = await $.command.run(tddInput('status'))
  const advises = (status.text ?? '').includes('advised, not refused')
  const res = (await $.tool
    .call({ tool: 'Write', file_path: '/repo/README.md', content: 'docs' })
    .catch((r: unknown) => r)) as { deny?: string; result?: unknown }
  if (advises) {
    expect(res.deny).toBeUndefined()
    expect(toasts.join(' ')).toContain('no TDD cycle is active')
  } else {
    expect(res.deny ?? '').toContain('production code')
  }
})

test('lockdown strictness refuses an idle production write with any Kit', async ($, on) => {
  stubStore(on, 'idle')
  stubNoKitRun(on, '{"command": ["npx", "vitest", "run"], "strictness": "lockdown"}')
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  const res = (await $.tool
    .call({ tool: 'Write', file_path: '/repo/src/app.ts', content: 'x' })
    .catch((r: unknown) => r)) as { deny?: string }
  expect(res.deny ?? '').toContain('production code')
})
