import { expect, test } from 'claude-code/testing'

function commandInput(command: string) {
  return {
    command,
    args: '',
    origin: { kind: 'plugin', name: 'migration-sentinel' },
    presentation: { isFullscreen: false, columns: 80 },
  } as const
}

// An empty workspace: no stored values, no files, git and shell commands print nothing.
function stubEngine(
  on: Parameters<Parameters<typeof test>[1]>[1],
  fsRead?: (path: string) => { value: string },
  uiToast?: () => { value: undefined },
): void {
  const missing = (): never => {
    throw new Error('ENOENT: no such file')
  }
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('fs.read', (_$, e) => (fsRead ? fsRead((e as { path: string }).path) : missing()))
  on('fs.stat', missing)
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 0 } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => (uiToast ? uiToast() : { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

test('/migration answers with text when run with no arguments', async ($, on) => {
  stubEngine(on)
  const answer = await $.command.run(commandInput('migration'))
  expect(typeof answer.text).toBe('string')
  expect(answer.text.length).toBeGreaterThan(0)
})

test('migration-sentinel lets a harmless Bash call through', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }))
  const outcome = await $.tool.call({ tool: 'Bash', command: 'ls' }).then(
    () => 'allowed',
    () => 'denied',
  )
  expect(outcome).toBe('allowed')
})

test('/migration check detects destructive ActiveRecord DSL in db/migrate/*.rb', async ($, on) => {
  stubEngine(on, (path) => {
    if (
      path === 'db/migrate/20260401_cleanup.rb' ||
      path.endsWith('/db/migrate/20260401_cleanup.rb')
    ) {
      return {
        value:
          'class Cleanup < ActiveRecord::Migration[8.0]\n  def change\n    drop_table :legacy\n    add_index :users, :email\n  end\nend\n',
      }
    }
    throw new Error('ENOENT')
  })

  const answer = await $.command.run({
    ...commandInput('migration'),
    args: 'check db/migrate/20260401_cleanup.rb',
  })
  expect(answer.text).toContain('destructive drop-table-rb')
  expect(answer.text).toContain('review add-index-not-concurrent')
})

test('migration-sentinel warns and lets the write in when its own check crashes', async ($, on) => {
  stubEngine(on)
  // A test hook that throws is skipped, so the state write is refused to make the mod's own call fail.
  on('state.set', () => ({ deny: 'simulated crash' }))
  let ran = false
  on('tool.call', () => {
    ran = true
    return { result: 'ok' }
  })
  const res = await $.tool.call({
    tool: 'Write',
    file_path: 'db/migrate/20260401_bad.sql',
    content: 'DROP TABLE users;\n',
  })
  expect((res as { deny?: string }).deny).toBeUndefined()
  expect(ran).toBe(true)
  expect(JSON.stringify((res as { context?: unknown }).context ?? [])).toContain(
    'migration-sentinel: ',
  )
})
