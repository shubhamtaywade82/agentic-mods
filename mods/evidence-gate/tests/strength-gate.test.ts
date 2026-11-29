import { expect, test } from 'claude-code/testing'

// A workspace that requires a current strength run. One evidence command is configured and no
// check is required, so the required checks pass and only the strength gate can refuse a commit.
function configJson(gateMode: 'enforce' | 'warn'): string {
  return JSON.stringify({
    evidence: { required: [], commands: { build: [['true']] }, gateMode, strength: { required: true } },
  })
}

function stubWorkspace(on: Parameters<Parameters<typeof test>[1]>[1], gateMode: 'enforce' | 'warn'): void {
  const files: Record<string, string> = { 'config.json': configJson(gateMode) }
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('fs.read', (_$, e) => {
    const path = (e as { path: string }).path
    const text = Object.entries(files).find(([name]) => path.endsWith(name))?.[1]
    if (text === undefined) throw new Error('ENOENT: no such file')
    return { value: text }
  })
  on('fs.stat', () => {
    throw new Error('ENOENT: no such file')
  })
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 0 } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

// A refusal may come back as a rejection or as a resolved { deny } result; both are read as text.
async function commitOutcome($: Parameters<Parameters<typeof test>[1]>[0]): Promise<string> {
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "change"' }).catch(
    (err: unknown) => ({ rejected: String(err) }),
  )
  return JSON.stringify(result)
}

test('a git commit is refused when strength is required and no run is recorded', async ($, on) => {
  stubWorkspace(on, 'enforce')
  on('tool.call', () => ({ result: 'ok' }))
  expect(await commitOutcome($)).toMatch(/test strength/)
})

test('in warn mode a git commit is not refused when no strength run is recorded', async ($, on) => {
  stubWorkspace(on, 'warn')
  on('tool.call', () => ({ result: 'ok' }))
  expect(await commitOutcome($)).not.toMatch(/test strength/)
})
