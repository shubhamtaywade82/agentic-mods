import { expect, test } from 'claude-code/testing'

const NOW = Date.parse('2026-12-05T12:00:00.000Z')
const PROFILE = 'name: shop\ncodeIntelligence:\n  provider: rails-flow-explorer\n'
const SNAPSHOT = JSON.stringify({
  provenance: {
    repository: '/work/shop',
    revision: 'abc1234',
    dirty: false,
    generatedAt: '2026-12-05T10:00:00.000Z',
    stale: false,
  },
  changedFiles: ['app/services/charge.rb'],
  matchedSymbols: [{ id: 's:Charge', kind: 'service', label: 'Charge' }],
  invocationCallers: { direct: [], transitive: [] },
  dataDependencies: [],
  relatedTests: [],
  unverifiedRisks: [],
})

type Files = Record<string, string>
const saved: Record<string, unknown> = {}

function input(command: string, args = '') {
  return {
    command,
    args,
    origin: { kind: 'plugin', name: 'rfe-explorer' },
    presentation: { isFullscreen: false, columns: 80 },
  } as const
}

type ProcessOutput = { stdout: string; stderr: string; exitCode: number }
type ProcessRunner = (argv: string[]) => ProcessOutput

// The answer to `kit --version`. Every stub starts at a supported kit; a test may replace it after stubEngine.
const SUPPORTED_KIT: ProcessOutput = { stdout: '2.17.0\n', stderr: '', exitCode: 0 }
let kitVersion: ProcessOutput = SUPPORTED_KIT

function stubEngine(
  on: Parameters<Parameters<typeof test>[1]>[1],
  files: Files,
  head: string,
  run: ProcessRunner = () => ({ stdout: head, stderr: '', exitCode: head === '' ? 1 : 0 }),
) {
  kitVersion = SUPPORTED_KIT
  on('clock.now', () => ({ value: NOW }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', (_$, e) => {
    saved[e.key] = e.value
    return { value: undefined }
  })
  on('fs.read', (_$, e) => {
    const key = Object.keys(files).find((f) => e.path.endsWith(f))
    const body = key === undefined ? undefined : files[key]
    if (body === undefined) throw new Error('ENOENT')
    return { value: body }
  })
  on('fs.list', () => ({
    value: Object.keys(files)
      .filter((p) => p.endsWith('impact-analysis.json'))
      .map((p) => ({
        name: /runs\/([^/]+)\//.exec(p)?.[1] ?? '',
        kind: 'dir',
        size: 0,
        mtimeMs: NOW,
        isLink: false,
      })),
  }))
  on('fs.stat', () => ({
    value: { kind: 'file', size: 1, mtimeMs: NOW - 3 * 3_600_000, isLink: false },
  }))
  on('process.run', (_$, e) => {
    const argv = [...((e as { argv?: string[] }).argv ?? [])]
    return { value: argv[1] === '--version' ? kitVersion : run(argv) }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
}

const RUN = '.ai-kit/runs/FEAT-001/code-intelligence/impact-analysis.json'

test('/rfe names the one step left when the profile does not select RFE', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': 'name: shop\n' }, 'abc1234def')
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('does not select Rails Flow Explorer')
  expect(answer.text).toContain('Next: kit codeintel setup')
})

test('/rfe names kit init when the project has no kit profile yet', async ($, on) => {
  stubEngine(on, {}, 'abc1234def')
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('Next: kit init .')
})

test('/rfe works with no saved snapshot: it waits for a file to follow', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def')
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('waiting for Claude to read or edit')
})

test('/rfe saved points at kit verify when no snapshot exists yet', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def')
  const answer = await $.command.run(input('rfe', 'saved'))
  expect(answer.text).toContain('kit feature <ID> verify')
})

test('/rfe summarises a current snapshot', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE, [RUN]: SNAPSHOT }, 'abc1234def')
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('FEAT-001')
  expect(answer.text).toContain('current')
})

test('/rfe reports a moved HEAD as changed, never current', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE, [RUN]: SNAPSHOT }, 'ffff9990000')
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('changed')
})

test('/rfe refuses a malformed snapshot instead of showing it', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE, [RUN]: '{"nope":1}' }, 'abc1234def')
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('unavailable')
})

test('/rfe off is stored, and a bad mode is refused', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def')
  const ok = await $.command.run(input('rfe', 'off'))
  expect(ok.text).toContain('off')
  expect(saved.mode).toBe('off')
  const bad = await $.command.run(input('rfe', 'sometimes'))
  expect(bad.text).toContain('Usage')
})

// The kit's real stdout for `kit code search --args '{"query":"ApplicationController"}'` on an external project.
const KIT_SEARCH =
  '{"ok":true,"tool":"search","result":{"status":"ok","result":{"provenance":{"repository":"5176031539f6",' +
  '"revision":"89ab229+dirty.aecb867f","dirty":true,"dirtyHash":"aecb867f","generatedAt":"2026-12-07T03:12:46.361Z",' +
  '"stale":false,"sources":["rails-flow-explorer"]},"notes":["Static analysis only."],"matches":[{"id":' +
  '"controller:ApplicationController","kind":"controller","label":"ApplicationController",' +
  '"file":"app/controllers/application_controller.rb","matchedBy":"label"}]}}}'

test('/rfe search asks the kit for the query and summarises its answer', async ($, on) => {
  const calls: string[][] = []
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def', (argv) => {
    calls.push(argv)
    return { stdout: KIT_SEARCH, stderr: '', exitCode: 0 }
  })
  const answer = await $.command.run(input('rfe', 'search ApplicationController'))
  expect(calls[0]).toEqual(['kit', 'code', 'search', '--args', '{"query":"ApplicationController"}', '--project', '.'])
  expect(answer.text).toContain('1 match at 89ab229+dirty.aecb867f')
  expect(answer.text).toContain('uncommitted changes')
})

test('/rfe search shows a state the kit reports, with its reason', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def', () => ({
    stdout: '{"ok":true,"tool":"search","result":{"status":"unavailable","reason":"provider down"}}',
    stderr: '',
    exitCode: 0,
  }))
  const answer = await $.command.run(input('rfe', 'search Widget'))
  expect(answer.text).toBe('RFE search unavailable: provider down')
})

test('/rfe search refuses output that is not the kit shape, and never shows it as matches', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def', () => ({
    stdout: '{"nope":1}',
    stderr: '',
    exitCode: 0,
  }))
  const answer = await $.command.run(input('rfe', 'search Widget'))
  expect(answer.text).toBe('RFE search failed: the kit printed an unexpected shape')
})

test('/rfe search with no query prints usage and asks the kit nothing', async ($, on) => {
  const calls: string[][] = []
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def', (argv) => {
    calls.push(argv)
    return { stdout: '', stderr: '', exitCode: 0 }
  })
  const answer = await $.command.run(input('rfe', 'search'))
  expect(answer.text).toBe('Usage: /rfe search <query>')
  expect(calls).toEqual([])
})

test('/rfe search against a kit without `kit code` says what to update, not a raw failure', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def', () => ({
    stdout: '',
    stderr: "kit: unknown command 'code'\nRun 'kit --help' for usage.\n",
    exitCode: 1,
  }))
  const answer = await $.command.run(input('rfe', 'search Widget'))
  expect(answer.text).toContain('RFE search unsupported: the installed Agentic SDLC Kit has no `kit code` command')
  expect(answer.text).toContain('npm install -g @agentic-sdlc-kit/cli')
})

test('/rfe search checks the kit version first, and an older kit is unsupported with no search made', async ($, on) => {
  const calls: string[][] = []
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def', (argv) => {
    calls.push(argv)
    return { stdout: KIT_SEARCH, stderr: '', exitCode: 0 }
  })
  kitVersion = { stdout: '1.13.0\n', stderr: '', exitCode: 0 }
  const answer = await $.command.run(input('rfe', 'search Widget'))
  expect(answer.text).toContain('RFE search unsupported: the installed Agentic SDLC Kit is 1.13.0')
  expect(answer.text).toContain('1.14.0 or later is needed')
  expect(calls).toEqual([])
})

test('/rfe search with no kit installed says the kit is unavailable, and names the install command', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE }, 'abc1234def', () => ({ stdout: '', stderr: '', exitCode: 0 }))
  kitVersion = { stdout: '', stderr: 'kit: command not found', exitCode: 127 }
  const answer = await $.command.run(input('rfe', 'search Widget'))
  expect(answer.text).toContain('RFE search unavailable: the Agentic SDLC Kit is not installed or not on PATH')
  expect(answer.text).toContain('npm install -g @agentic-sdlc-kit/cli')
})

const STATE_RUN = '/var/kit/shop-1a2b3c4d/runs/FEAT-001/code-intelligence/impact-analysis.json'
const stateRootAnswer = (stateRoot: string, source: string): ProcessOutput => ({
  stdout: JSON.stringify({ projectRoot: '/work/shop', stateRoot, projectId: 'shop-1a2b3c4d', source }),
  stderr: '',
  exitCode: 0,
})

test('/rfe reads the snapshot from the state root kit state-root reports, outside the repository', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE, [STATE_RUN]: SNAPSHOT }, 'abc1234def', (argv) =>
    argv[1] === 'state-root' ? stateRootAnswer('/var/kit/shop-1a2b3c4d', 'global-config') : { stdout: 'abc1234def', stderr: '', exitCode: 0 },
  )
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('FEAT-001')
  expect(answer.text).not.toContain('kit state-root unavailable')
})

test('/rfe reads the repository-local runs, and says so, when kit state-root is unavailable', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE, [RUN]: SNAPSHOT }, 'abc1234def')
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('FEAT-001')
  expect(answer.text).toContain('kit state-root unavailable; reading the repository-local .ai-kit/runs')
})

test('/rfe keeps the repository-local layout when kit state-root reports a root inside the repository', async ($, on) => {
  stubEngine(on, { '.ai-kit/project.yml': PROFILE, [RUN]: SNAPSHOT }, 'abc1234def', (argv) =>
    argv[1] === 'state-root' ? stateRootAnswer('/work/shop/.ai-kit', 'default') : { stdout: 'abc1234def', stderr: '', exitCode: 0 },
  )
  const answer = await $.command.run(input('rfe'))
  expect(answer.text).toContain('FEAT-001')
  expect(answer.text).not.toContain('kit state-root unavailable')
})
