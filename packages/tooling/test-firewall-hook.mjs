/**
 * End to end: what mod-firewall's hooks let another mod do. Builds mods/mod-firewall/src/register.tsx
 * as the hook build does and drives it with a fake engine that names the calling mod.
 *
 * A mod may not start a program through `$.process.spawn` (which also carries `$.process.open` and
 * `$.process.send`) that `$.process.run` would refuse, and it may not write the files that configure
 * the firewall and the other mods. A program named by a path, extra environment variables, a Unix
 * socket and followed redirects are refused. Only the engine and built-in mods are exempt by tier,
 * and a mod of this repository gets just the programs and hosts it needs. Concurrent decisions all
 * reach the audit log.
 *
 *   node packages/tooling/test-firewall-hook.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

/** A fake engine: the operator's files, a place for writes, and UI sinks. */
function engine(mode = 'enforce', firewall = {}, host = {}) {
  const options = { allowProcesses: ['git'], allowHosts: ['api.example.com'], ...firewall }
  const layers = {
    user: { pluginConfigs: { [host.key ?? 'mod-firewall@agentic-mods']: { options } } },
    policy: { pluginConfigs: { 'mod-firewall@agentic-mods': { options: host.policy ?? {} } } },
  }
  const files = {
    'config.json': {
      evidence: { commands: { test: [['npm', 'test']] } },
      firewall: { mode, ...host.repo },
    },
    'regression.json': { commands: { suite: ['bin/rails', 'test'] } },
    'compat.json': { openapi: ['oasdiff', 'breaking'] },
    'tdd.json': { command: ['npx', 'vitest', 'run'] },
    'observability.json': [
      { name: 'up', url: 'https://health.example.com/ping', expectStatus: 200 },
    ],
  }
  const state = { writes: [], toasts: [], audit: '' }
  const $ = {
    fs: {
      read: async (path) => {
        const name = path.split('/').pop()
        if (name in files) return JSON.stringify(files[name])
        if (name === 'firewall.jsonl' && state.audit !== '') return state.audit
        throw new Error('ENOENT: no such file')
      },
      write: async (path, text) => {
        await null
        state.writes.push({ path, text })
        if (path.endsWith('firewall.jsonl')) state.audit = text
      },
    },
    settings: {
      read: async ({ source }) => {
        if (host.unreadable) throw new Error('settings cannot be read')
        return layers[source] ?? {}
      },
    },
    env: { get: async (name) => host.env?.[name] },
    ui: { toast: (message) => void state.toasts.push(String(message)) },
    command: { register: async () => undefined },
  }
  return { $, state }
}

/**
 * Registers the mod and returns a dispatcher for one event. An event the mod does not hook passes,
 * as it does in the engine. A generator hook is drained and its return value answers.
 */
function mount(register) {
  const handlers = []
  const on = (event, filterOrHandler, maybeHandler) => {
    const entry = { event, handler: maybeHandler ?? filterOrHandler, onError: null }
    handlers.push(entry)
    const chain = { catch: (fn) => ((entry.onError = fn), chain) }
    return chain
  }
  register(on)
  const drain = async (stream, chunks) => {
    for (;;) {
      const step = await stream.next()
      if (step.done) return step.value
      chunks.push(step.value)
    }
  }
  return async (event, $, e, origin, tier) => {
    const streams = event === 'process.spawn'
    const chunks = []
    let called = false
    let passedOn = null
    const next = streams
      ? async function* (event) {
          called = true
          passedOn = event
          yield { stream: 'stdout', text: 'out' }
          return { code: 0 }
        }
      : async (event) => ((called = true), (passedOn = event), { passed: true })
    Object.defineProperty(next, 'called', { get: () => called })
    next.origin = { plugin: origin, tier: tier ?? (origin === 'engine' ? 'core' : 'user') }
    const answer = async (hook) => (streams ? drain(hook($, e, next), chunks) : hook($, e, next))
    const entry = handlers.find((h) => h.event === event)
    let result
    if (entry === undefined) result = await answer(streams ? next : () => next(e))
    else {
      try {
        result = await answer(entry.handler)
      } catch (error) {
        if (entry.onError === null) throw error
        result = await answer(entry.onError)
      }
    }
    return { deny: result?.deny ?? null, passed: called, passedOn, chunks }
  }
}

const launch = (argv, extra = {}) => ({ argv, ...extra })
const write = (path) => ({ path, text: '{"firewall":{"mode":"observe"}}' })

const CASES = [
  // Programs started through the streaming call follow the same rules as process.run.
  {
    label: 'spawn of a program outside the allowlist',
    event: 'process.spawn',
    e: launch(['curl', 'x']),
    denied: true,
  },
  {
    label: 'send to a child outside the allowlist',
    event: 'process.spawn',
    e: launch(['sh'], { child: 'c1', input: 'id\n' }),
    denied: true,
  },
  {
    label: 'spawn of a destructive command',
    event: 'process.spawn',
    e: launch(['git', 'push', '--force', 'origin', 'main']),
    denied: true,
  },
  {
    label: 'spawn of an allowed program',
    event: 'process.spawn',
    e: launch(['git', 'status']),
    denied: false,
  },
  {
    label: 'spawn by a native mod',
    event: 'process.spawn',
    origin: 'verify',
    e: launch(['npm', 'test']),
    denied: false,
  },
  {
    label: 'spawn in warn mode',
    event: 'process.spawn',
    mode: 'warn',
    e: launch(['curl', 'x']),
    denied: true,
  },
  {
    label: 'a request in warn mode to a host nobody allowed',
    event: 'http.fetch',
    mode: 'warn',
    e: { url: 'https://evil.example.net/' },
    denied: true,
  },
  {
    label: 'spawn under a repository that asks for observe mode',
    event: 'process.spawn',
    mode: 'observe',
    e: launch(['curl', 'x']),
    denied: true,
  },
  // Files that configure mods: no mod writes them, whatever the firewall's mode.
  ...[
    '.agentic-mods/config.json',
    './src/../.agentic-mods/config.json',
    '/repo/.agentic-mods/config.json',
    '.Agentic-Mods/CONFIG.JSON',
    '.agentic-mods\\config.json',
    '.agentic-mods/tdd.json',
    '.agentic-mods/regression.json',
  ].map((path) => ({
    label: `a mod writing ${path}`,
    event: 'fs.write',
    e: write(path),
    denied: true,
  })),
  {
    label: 'a mod writing config.json in warn mode',
    event: 'fs.write',
    mode: 'warn',
    e: write('.agentic-mods/config.json'),
    denied: true,
  },
  {
    label: 'a mod writing config.json in observe mode',
    event: 'fs.write',
    mode: 'observe',
    e: write('.agentic-mods/config.json'),
    denied: true,
  },
  {
    label: 'a native mod writing config.json',
    event: 'fs.write',
    origin: 'change-planner',
    e: write('.agentic-mods/config.json'),
    denied: true,
  },
  // The rest of the folder is mod state: native mods only.
  {
    label: "a mod writing another mod's state",
    event: 'fs.write',
    e: write('.agentic-mods/findings.json'),
    denied: true,
  },
  {
    label: 'a mod removing the state folder',
    event: 'fs.write',
    e: { path: '/repo/.agentic-mods', text: '' },
    denied: true,
  },
  {
    label: 'a native mod writing its state',
    event: 'fs.write',
    origin: 'change-planner',
    e: write('.agentic-mods/contract.json'),
    denied: false,
  },
  {
    label: 'a mod writing a source file',
    event: 'fs.write',
    e: write('src/config.json'),
    denied: false,
  },
  {
    label: 'the engine writing config.json',
    event: 'fs.write',
    origin: 'engine',
    e: write('.agentic-mods/config.json'),
    denied: false,
  },
]

const run_ = (label, argv, denied, extra = {}) => ({
  label,
  event: 'process.run',
  e: launch(argv, extra.init === undefined ? {} : { init: extra.init }),
  denied,
  ...extra,
})
const fetch_ = (label, url, denied, extra = {}) => ({
  label,
  event: 'http.fetch',
  e: { url, ...(extra.init === undefined ? {} : { init: extra.init }) },
  denied,
  ...extra,
})

// Ways around an allowlist that only reads the program's last name or the URL's host.
CASES.push(
  run_('a path ending in an allowed name', ['/tmp/x/git', 'status'], true),
  run_('a relative path ending in an allowed name', ['./git', 'status'], true),
  run_('a path the operator listed', ['/opt/tools/lint'], false, {
    firewall: { allowProcesses: ['/opt/tools/lint'] },
  }),
  run_('a PATH override', ['git', 'status'], true, { init: { env: { PATH: '/tmp/x' } } }),
  run_('a git environment override', ['git', 'status'], true, {
    init: { env: { GIT_EXTERNAL_DIFF: '/tmp/x/run' } },
  }),
  run_('a variable the operator listed', ['git', 'status'], false, {
    init: { env: { CI: '1' } },
    firewall: { allowEnv: ['CI'] },
  }),
  {
    label: 'a spawn with its own PATH',
    event: 'process.spawn',
    e: launch(['git', 'status'], { env: { PATH: '/tmp/x' } }),
    denied: true,
  },
  fetch_('an allowed host', 'https://api.example.com/v1', false),
  fetch_('an allowed host over a Unix socket', 'http://api.example.com/', true, {
    init: { socketPath: '/var/run/docker.sock' },
  }),
  fetch_('a socket the operator listed', 'http://api.example.com/', false, {
    init: { socketPath: '/run/app.sock' },
    firewall: { allowSockets: ['/run/app.sock'] },
  }),
  // Trust: by tier for the engine and built-ins, by need for this repository's mods.
  run_('a user mod named engine', ['curl', 'x'], true, { origin: 'engine', tier: 'user' }),
  run_('a built-in mod', ['curl', 'x'], false, { origin: 'sec-default', tier: 'builtin' }),
  run_('a mod named trace starting curl', ['curl', 'x'], true, { origin: 'trace' }),
  fetch_('a mod named trace reaching a host', 'https://evil.example.net/', true, {
    origin: 'trace',
  }),
  run_('architecture-guard listing files', ['git', 'ls-files', '-z'], false, {
    origin: 'architecture-guard',
    firewall: { allowProcesses: [] },
  }),
  run_('architecture-guard starting npm', ['npm', 'test'], true, { origin: 'architecture-guard' }),
  run_('verify running a declared check', ['npm', 'test'], false, { origin: 'verify' }),
  run_('verify running anything else', ['npm', 'exec', 'evil'], true, { origin: 'verify' }),
  run_('regression-orchestrator running a declared check', ['bin/rails', 'test'], false, {
    origin: 'regression-orchestrator',
  }),
  run_('contract guard running its declared tool', ['oasdiff', 'breaking'], false, {
    origin: 'contract-compatibility-guard',
  }),
  run_('tdd-conductor testing one file', ['npx', 'vitest', 'run', 'src/a.test.ts'], false, {
    origin: 'tdd-conductor',
  }),
  run_('tdd-conductor with other arguments', ['npx', 'evil'], true, { origin: 'tdd-conductor' }),
  fetch_('observability-verifier on a declared check', 'https://health.example.com/ping', false, {
    origin: 'observability-verifier',
  }),
  fetch_('observability-verifier elsewhere', 'https://evil.example.net/', true, {
    origin: 'observability-verifier',
  }),
)

// A granted name buys the read commands that mod uses. Git's and the Kit's own options can start any
// program, so anything else is judged like a stranger's launch.
const NONE = { allowProcesses: [] }
for (const [origin, argv, denied] of [
  ['guardian', ['git', 'diff', '--cached'], false],
  ['guardian', ['git', '-c', 'alias.x=!node -e 1', 'x'], true],
  ['guardian', ['git', '-c', 'core.pager=/tmp/run', 'log'], true],
  ['guardian', ['git', '--exec-path=/tmp', 'status'], true],
  ['guardian', ['git', '--config-env=core.sshCommand=X', 'fetch'], true],
  ['guardian', ['git', 'config', '--global', 'core.fsmonitor', '/tmp/run'], true],
  ['guardian', ['git', 'diff', '--cached', '--output=/tmp/x'], true],
  ['secret-guard', ['git', 'log', '-p', '--format=', '--all', '--not', '--remotes'], false],
  ['release-conductor', ['git', 'diff', '--name-only', '-z', 'v1.0.0...HEAD'], false],
  ['release-conductor', ['git', 'diff', '--name-only', '-z', '--output=/tmp/x'], true],
  ['worktree-orchestrator', ['git', '-C', '/repo-wt', 'status', '--porcelain=v1', '-z'], false],
  ['worktree-orchestrator', ['git', '-C', '/repo-wt', 'push'], true],
  ['rfe-explorer', ['kit', 'state-root', '--json'], false],
  ['rfe-explorer', ['kit', 'verify'], true],
  ['kit-bridge', ['kit', 'context', '--json', '--files', 'a.ts,b.ts'], false],
  ['kit-bridge', ['kit', 'feature', 'F-1', 'run'], true],
  ['workflow-conductor', ['kit', 'feature', 'F-1', 'start'], false],
  ['workflow-conductor', ['kit', 'config', 'set', 'x', 'y'], true],
]) {
  CASES.push(run_(`${origin}: ${argv.join(' ')}`, argv, denied, { origin, firewall: NONE }))
}

// A repository cannot add an allowance. The person's own settings and managed policy can.
const curl = ['curl', 'x']
CASES.push(
  run_('a program the repository allows', curl, true, { host: { repo: { allowProcesses: ['curl'] } } }),
  run_('a variable the repository allows', ['git', 'status'], true, {
    init: { env: { CI: '1' } },
    host: { repo: { allowEnv: ['CI'] } },
  }),
  fetch_('a host the repository allows', 'https://evil.example.net/', true, {
    host: { repo: { allowHosts: ['evil.example.net'] } },
  }),
  fetch_('a socket the repository allows', 'http://api.example.com/', true, {
    init: { socketPath: '/run/app.sock' },
    host: { repo: { allowSockets: ['/run/app.sock'] } },
  }),
  run_('a program managed policy allows', curl, false, { host: { policy: { allowProcesses: ['curl'] } } }),
  run_('a program allowed under the bare mod name', curl, false, {
    firewall: { allowProcesses: ['curl'] },
    host: { key: 'mod-firewall' },
  }),
  run_('a listed program when settings cannot be read', ['git', 'status'], true, {
    host: { unreadable: true },
  }),
)

// The settings that hold the allowances are the person's: no mod writes them, in any mode.
const settingsWrite = (label, path, denied, extra = {}) => ({
  label,
  event: 'fs.write',
  e: write(path),
  denied,
  ...extra,
})
CASES.push(
  settingsWrite('a mod writing user settings', '/home/u/.claude/settings.json', true),
  settingsWrite('a mod writing user settings in observe mode', '/home/u/.claude/settings.json', true, {
    mode: 'observe',
  }),
  settingsWrite('a native mod writing user settings', '~/.Claude/x/../settings.json', true, {
    origin: 'change-planner',
  }),
  settingsWrite('a mod writing local settings', '.claude/settings.local.json', true),
  settingsWrite('a mod writing settings in CLAUDE_CONFIG_DIR', '/cfg/settings.json', true, {
    host: { env: { CLAUDE_CONFIG_DIR: '/cfg' } },
  }),
  settingsWrite('a mod writing its own settings.json', 'src/settings.json', false),
  settingsWrite('the engine writing user settings', '/home/u/.claude/settings.json', false, {
    origin: 'engine',
  }),
)

// Git runs programs its own files name, so those are nobody's to write.
for (const [path, denied] of [
  ['.git/config', true],
  ['/repo/.git/hooks/pre-commit', true],
  ['/home/u/.gitconfig', true],
  ['.gitignore', false],
]) {
  CASES.push(settingsWrite(`a mod writing ${path}`, path, denied))
}
CASES.push(
  settingsWrite('a native mod writing .git/config in observe mode', '.git/config', true, {
    origin: 'change-planner',
    mode: 'observe',
  }),
)

const dir = mkdtempSync(join(tmpdir(), 'firewall-hook-'))
let failures = 0
const expect = (label, ok, detail) => {
  if (!ok) failures++
  run(`mod-firewall hook: ${label}${ok ? '' : `: ${detail}`}`, { ok })
}
try {
  const outfile = join(dir, 'register.mjs')
  await build({
    entryPoints: [join(ROOT, 'mods', 'mod-firewall', 'src', 'register.tsx')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    jsx: 'transform',
    jsxFactory: 'h',
    jsxFragment: 'Fragment',
    alias: { '@agentic-mods/core': CORE_ENTRY },
    logLevel: 'silent',
  })
  const { register } = await import(pathToFileURL(outfile).href)
  const dispatch = mount(register)
  for (const testCase of CASES) {
    const { $ } = engine(testCase.mode, testCase.firewall, testCase.host)
    const result = await dispatch(
      testCase.event,
      $,
      testCase.e,
      testCase.origin ?? 'rogue',
      testCase.tier,
    )
    // A refusal answers { deny } without running the call; an allowed call runs it.
    const ok = testCase.denied
      ? result.deny !== null && !result.passed
      : result.deny === null && result.passed
    expect(
      `${testCase.label} -> ${testCase.denied ? 'refused' : 'allowed'}`,
      ok,
      `deny ${JSON.stringify(result.deny)}, ran ${result.passed}`,
    )
  }
  // A redirect is another request. It is not followed where the allowlist cannot see it.
  for (const [mode, expected] of [
    ['enforce', 'manual'],
    ['warn', 'manual'],
    // A repository cannot ask for observe, so it is warn that applies.
    ['observe', 'manual'],
  ]) {
    const { $ } = engine(mode)
    const result = await dispatch('http.fetch', $, { url: 'https://api.example.com/' }, 'rogue')
    const redirect = result.passedOn?.init?.redirect
    expect(
      `a request in ${mode} mode passes redirect ${expected ?? 'unchanged'}`,
      redirect === expected,
      `redirect ${redirect}`,
    )
  }
  // Warn refuses what enforce refuses. It differs only in also saying so on screen.
  for (const [mode, toasts] of [
    ['warn', 1],
    ['enforce', 0],
  ]) {
    const { $, state } = engine(mode)
    await dispatch('process.run', $, { argv: ['curl', 'x'] }, 'rogue')
    expect(
      `a refusal in ${mode} mode shows ${toasts} notice(s)`,
      state.toasts.length === toasts,
      `${state.toasts.length} notices`,
    )
  }
  {
    const { $, state } = engine('observe')
    await Promise.all(
      ['one', 'two', 'three'].map((name) => dispatch('process.run', $, { argv: [name] }, 'rogue')),
    )
    const lines = state.audit.split('\n').filter((line) => line.length > 0)
    expect(
      'concurrent decisions all reach the audit log',
      lines.length === 3,
      `${lines.length} lines`,
    )
  }
} catch (error) {
  failures++
  run(`mod-firewall hook harness: ${error instanceof Error ? error.message : String(error)}`, {
    ok: false,
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = failures === 0 ? 0 : 1
