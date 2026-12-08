import { expect, test } from 'claude-code/testing'

const impactInput = {
  command: 'impact',
  args: '',
  origin: { kind: 'plugin', name: 'test-impact' },
  presentation: { isFullscreen: false, columns: 80 },
} as const

const FILES: Record<string, string> = {
  'src/a.ts': 'export const a = 1\n',
  'src/a.test.ts': "import { a } from './a'\n",
  'src/new.ts': 'export const fresh = 2\n',
}

function stubRepo(on: Parameters<Parameters<typeof test>[1]>[1], status: string): void {
  on('process.run', (_$, e) => {
    const argv = (e as { argv: string[] }).argv
    if (argv[1] === 'ls-files')
      return { value: { stdout: 'src/a.ts\0src/a.test.ts\0', stderr: '', exitCode: 0 } }
    return { value: { stdout: status, stderr: '', exitCode: 0 } }
  })
  on('fs.stat', () => ({ value: { size: 100 } }))
  on('fs.read', (_$, e) => ({ value: FILES[(e as { path: string }).path] ?? '' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
}

test('a new untracked source file is reported as untested', async ($, on) => {
  stubRepo(on, '?? src/new.ts\0')
  const answer = await $.command.run(impactInput)
  expect(answer.text).toContain('changed code with no test reaching it: src/new.ts')
})

test('an edited test file is selected to run', async ($, on) => {
  stubRepo(on, ' M src/a.test.ts\0')
  const answer = await $.command.run(impactInput)
  expect(answer.text).toContain('tests to run (1): src/a.test.ts')
})

test('a failing git status means the impact is unknown', async ($, on) => {
  on('process.run', (_$, e) => {
    const argv = (e as { argv: string[] }).argv
    if (argv[1] === 'ls-files') return { value: { stdout: 'src/a.ts\0', stderr: '', exitCode: 0 } }
    return { value: { stdout: '', stderr: 'fatal', exitCode: 128 } }
  })
  on('fs.stat', () => ({ value: { size: 100 } }))
  on('fs.read', () => ({ value: '' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const answer = await $.command.run(impactInput)
  expect(answer.text).toContain('Run the full suite')
})

test('traces changed Rails model to dependent service spec and direct test', async ($, on) => {
  const railsFiles: Record<string, string> = {
    'app/models/user.rb': 'class User < ApplicationRecord; end\n',
    'app/services/billing_service.rb': 'class BillingService; def call; User.first; end; end\n',
    'spec/models/user_spec.rb': "RSpec.describe 'User' do; end\n",
    'spec/services/billing_service_spec.rb': 'RSpec.describe BillingService do; end\n',
  }
  on('process.run', (_$, e) => {
    const argv = (e as { argv: string[] }).argv
    if (argv[1] === 'ls-files')
      return {
        value: { stdout: `${Object.keys(railsFiles).join('\0')}\0`, stderr: '', exitCode: 0 },
      }
    return { value: { stdout: ' M app/models/user.rb\0', stderr: '', exitCode: 0 } }
  })
  on('fs.stat', () => ({ value: { size: 100 } }))
  on('fs.read', (_$, e) => {
    const req = (e as { path: string }).path
    const match = Object.keys(railsFiles).find((k) => req === k || req.endsWith(`/${k}`))
    return { value: match === undefined ? '' : (railsFiles[match] ?? '') }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const answer = await $.command.run(impactInput)
  expect(answer.text).toContain(
    'tests to run (2): spec/models/user_spec.rb, spec/services/billing_service_spec.rb',
  )
})

test('triggers full suite when Rails shared configuration like config/routes.rb changes', async ($, on) => {
  on('process.run', (_$, e) => {
    const argv = (e as { argv: string[] }).argv
    if (argv[1] === 'ls-files')
      return { value: { stdout: 'config/routes.rb\0', stderr: '', exitCode: 0 } }
    return { value: { stdout: ' M config/routes.rb\0', stderr: '', exitCode: 0 } }
  })
  on('fs.stat', () => ({ value: { size: 100 } }))
  on('fs.read', () => ({ value: '' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const answer = await $.command.run(impactInput)
  expect(answer.text).toContain('Run the full suite: shared configuration changed')
})
