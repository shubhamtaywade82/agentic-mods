import { expect, test } from 'claude-code/testing'

function commandInput(command: string) {
  return {
    command,
    args: '',
    origin: { kind: 'plugin', name: 'architecture-guard' },
    presentation: { isFullscreen: false, columns: 80 },
  } as const
}

// An empty workspace: no stored values, no files, git and shell commands print nothing.
function stubEngine(
  on: Parameters<Parameters<typeof test>[1]>[1],
  overrides: {
    fsRead?: (path: string) => { value: string }
    processRun?: (argv: string[]) => { value: { stdout: string; stderr: string; exitCode: number } }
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
  on('process.run', (_$, e) =>
    overrides.processRun
      ? overrides.processRun((e as { argv: string[] }).argv)
      : { value: { stdout: '', stderr: '', exitCode: 0 } },
  )
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

test('/architecture answers with text when run with no arguments', async ($, on) => {
  stubEngine(on)
  const answer = await $.command.run(commandInput('architecture'))
  expect(typeof answer.text).toBe('string')
  expect(answer.text.length).toBeGreaterThan(0)
})

test('architecture-guard lets a harmless Bash call through', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }))
  const outcome = await $.tool.call({ tool: 'Bash', command: 'ls' }).then(
    () => 'allowed',
    () => 'denied',
  )
  expect(outcome).toBe('allowed')
})

test('architecture-guard enforces layer rules on edited Rails files via Zeitwerk constants', async ($, on) => {
  const railsConfig = JSON.stringify({
    architecture: {
      mode: 'enforce',
      layers: [
        { name: 'controllers', paths: ['app/controllers/**'], mayDependOn: ['models'] },
        { name: 'models', paths: ['app/models/**'], mayDependOn: [] },
      ],
    },
  })
  stubEngine(on, {
    fsRead: (path) => {
      if (path === '.agentic-mods/config.json' || path.endsWith('/.agentic-mods/config.json')) {
        return { value: railsConfig }
      }
      throw new Error('ENOENT: no such file')
    },
    processRun: (argv) => {
      if (argv[1] === 'ls-files') {
        return {
          value: {
            stdout: 'app/models/order.rb\0app/controllers/orders_controller.rb\0',
            stderr: '',
            exitCode: 0,
          },
        }
      }
      return { value: { stdout: '', stderr: '', exitCode: 0 } }
    },
  })
  on('tool.call', () => ({ result: 'ok' }))

  const res = (await $.tool
    .call({
      tool: 'Edit',
      file_path: 'app/models/order.rb',
      old_string: 'class Order',
      new_string: 'class Order\n  def url; OrdersController.name; end\nend\n',
    })
    .catch((err: unknown) => err)) as { deny?: string }
  expect(typeof res?.deny === 'string' && res.deny.includes('orders_controller.rb')).toBe(true)
})
