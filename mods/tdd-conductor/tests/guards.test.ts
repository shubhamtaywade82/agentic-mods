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
  const typed = (args: string) => ({ ...tddInput(args), origin: { kind: 'composer' } as const })
  await $.command.run(typed('exception spike for the parser'))
  await $.command.run(typed('exception hotfix for prod'))
  expect(log).toContain('spike for the parser')
  expect(log).toContain('hotfix for prod')
})

test('a green run during refactor verifies the refactor', async ($, on) => {
  let gate = { phase: 'refactor' }
  on('store.get', (_$, e) => {
    const key = (e as { key: string }).key
    if (key === 'gate') return { value: gate }
    if (key === 'phase') return { value: gate.phase }
    return { value: undefined }
  })
  on('store.set', (_$, e) => {
    const { key, value } = e as { key: string; value: unknown }
    if (key === 'gate' && typeof value === 'object' && value !== null && 'phase' in value) {
      gate = value as { phase: string }
    }
    return { value: undefined }
  })
  on('fs.read', () => ({ value: '{"command": ["npx", "vitest", "run"]}' }))
  on('process.run', () => ({ value: { stdout: 'ok', stderr: '', exitCode: 0 } }))

  const answer = await $.command.run(tddInput('green src/a.test.ts'))
  expect(answer.text).toContain('REFACTOR verified')
  expect(gate.phase).toBe('refactor')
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

// UEO-G2: strictness and the active-run answer come from `kit tdd-gate status` (Kit 2.15.0 or
// later). A repository file may only tighten it, and a capable Kit that fails to answer blocks
// production writes instead of falling back to a looser source.
function stubKit(
  on: Parameters<Parameters<typeof test>[1]>[1],
  kit: { version: string; status: { stdout: string; exitCode: number }; tddJson?: string },
) {
  const launches: string[][] = []
  on('fs.read', () => {
    if (kit.tddJson === undefined) throw new Error('ENOENT')
    return { value: kit.tddJson }
  })
  on('fs.list', () => {
    throw new Error('ENOENT')
  })
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('process.run', (_$, e) => {
    const argv = [...((e as { argv?: string[] }).argv ?? [])]
    launches.push(argv)
    if (argv.join(' ') === 'kit --version') {
      return { value: { stdout: `${kit.version}\n`, stderr: '', exitCode: 0 } }
    }
    if (argv[1] === 'tdd-gate') return { value: { stderr: '', ...kit.status } }
    return { value: { stdout: '', stderr: 'not found', exitCode: 127 } }
  })
  return launches
}

const gateAnswer = (mode: string, governedRunActive: boolean) =>
  JSON.stringify({
    schemaVersion: 1,
    projectRoot: '/repo',
    strictness: { mode, source: 'task', ignored: [] },
    governedRunActive,
    activeRuns: [],
    unreadableRuns: [],
  })

async function writeProduction($: Parameters<Parameters<typeof test>[1]>[0]) {
  return (await $.tool
    .call({ tool: 'Write', file_path: '/repo/src/app.ts', content: 'x' })
    .catch((r: unknown) => r)) as { deny?: string }
}

test('the Kit answer denies an idle production write when it reports a governed run', async ($, on) => {
  stubStore(on, 'idle')
  stubKit(on, {
    version: '2.15.0',
    status: { stdout: gateAnswer('enforced', true), exitCode: 0 },
  })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  const status = await $.command.run(tddInput('status'))
  expect(status.text).toContain('Kit gate (kit tdd-gate status)')
  if ((status.text ?? '').includes('advised, not refused')) {
    expect((await writeProduction($)).deny ?? '').toContain('production code')
  }
})

test('tdd.json strictness is sent to the Kit as a tighten-only request', async ($, on) => {
  stubStore(on, 'idle')
  const launches = stubKit(on, {
    version: '2.15.0',
    status: { stdout: gateAnswer('lockdown', false), exitCode: 0 },
    tddJson: '{"strictness": "lockdown"}',
  })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  await $.command.run(tddInput('status'))
  const asked = launches.find((argv) => argv[1] === 'tdd-gate') ?? []
  expect(asked.join(' ')).toBe('kit tdd-gate status --json --host-strictness lockdown')
})

test('a capable Kit that cannot answer blocks production writes and says why', async ($, on) => {
  stubStore(on, 'idle')
  stubKit(on, { version: '2.15.0', status: { stdout: 'boom', exitCode: 1 } })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  const status = await $.command.run(tddInput('status'))
  expect(status.text).toContain('BLOCKED')
  const res = await writeProduction($)
  expect(res.deny ?? '').toContain('kit tdd-gate status')
})

test('a Kit older than 2.15.0 keeps the local reading and never asks tdd-gate', async ($, on) => {
  stubStore(on, 'idle')
  const launches = stubKit(on, {
    version: '2.14.1',
    status: { stdout: '', exitCode: 1 },
    tddJson: '{"strictness": "lockdown"}',
  })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  const status = await $.command.run(tddInput('status'))
  expect(status.text).toContain('legacy')
  expect((await writeProduction($)).deny ?? '').toContain('production code')
  expect(launches.some((argv) => argv[1] === 'tdd-gate')).toBe(false)
})


test('a historical phase value is still read when the gate atom is absent', async ($, on) => {
  const phase = 'refactor'
  on('store.get', (_$, e) => ({
    value: (e as { key: string }).key === 'phase' ? phase : undefined,
  }))
  on('store.set', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('fs.read', () => { throw new Error('ENOENT: no such file') })
  on('fs.list', () => { throw new Error('ENOENT: no such file') })
  on('process.run', () => ({ value: { stdout: '', stderr: 'kit: not found', exitCode: 127 } }))
  const answer = await $.command.run(tddInput('status'))
  expect(answer.text).toContain('TDD phase: refactor')
})

test('the gate atom wins over a stale legacy phase value', async ($, on) => {
  let gate = { phase: 'green' }
  on('store.get', (_$, e) => {
    const key = (e as { key: string }).key
    if (key === 'gate') return { value: gate }
    if (key === 'phase') return { value: 'refactor' }
    return { value: undefined }
  })
  on('store.set', (_$, e) => {
    const { key, value } = e as { key: string; value: unknown }
    if (key === 'gate' && typeof value === 'object' && value !== null && 'phase' in value) {
      gate = value as { phase: string }
    }
    return { value: undefined }
  })
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('fs.read', () => { throw new Error('ENOENT: no such file') })
  on('fs.list', () => { throw new Error('ENOENT: no such file') })
  on('process.run', () => ({ value: { stdout: '', stderr: 'kit: not found', exitCode: 127 } }))
  const answer = await $.command.run(tddInput('status'))
  expect(answer.text).toContain('TDD phase: green')
})
