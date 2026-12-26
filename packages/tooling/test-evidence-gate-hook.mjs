/**
 * End to end: the Kit's policy decision reaches the evidence-gate hook that Claude Code calls.
 *
 * Builds mods/evidence-gate/src/register.tsx with the hook build's JSX and alias settings, with
 * 'claude-code' replaced by a small in-memory stand-in (atom/read/update only), registers the mod
 * against a fake engine, records checks through the mod's own `/evidence run` command, then
 * calls the Bash tool.call hook for `git commit`, `git push` and `gh pr create`.
 *
 * For each action: a failed, stale or missing check is refused in enforce mode, current passing
 * evidence goes through, and warn mode warns instead of refusing. The refusal names the Kit
 * decision for the action's own kind (kind=commit, kind=push, kind=pull-request).
 *
 * Integrity: evidence counts only for the tree it was measured on. An edit made while a check ran,
 * a line that changes the tree before the git action, a git action aimed at another repository, a
 * session started in a subdirectory, an unreadable file and an empty list of required checks are all
 * refused. /verify-run honours evidence.runTimeoutMs.
 *
 * Trust: the repository's own config may tighten the gate and never loosen it. A `warn` or
 * `observe` gateMode, no configured commands, unreadable JSON and a longer maxAgeMinutes all leave
 * the gate enforcing with the default age.
 *
 *   node packages/tooling/test-evidence-gate-hook.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

const ACTIONS = [
  { name: 'commit', command: 'git commit -m "change"', kind: 'commit' },
  { name: 'push', command: 'git push origin HEAD', kind: 'push' },
  { name: 'pull request', command: 'gh pr create --fill', kind: 'pull-request' },
]

const HOST_STAND_IN = `
export function atom(key, initial) { return { key, initial } }
export async function read($, a) { return $.atoms.has(a) ? $.atoms.get(a) : a.initial }
export async function update($, a, fn) { $.atoms.set(a, fn(await read($, a))) }
`

/** Splits `git -C a -C b <args>` into the directories and the remaining arguments. */
function gitParts(argv) {
  const directories = []
  let index = 1
  while (argv[index] === '-C') {
    directories.push(argv[index + 1])
    index += 2
  }
  return { directories, args: argv.slice(index) }
}

/**
 * A fake engine: config, store, clock, git and check processes, UI sinks. The repository root is
 * /repo; a directory whose name contains `other` belongs to a second repository.
 */
function engine(gateMode, required = ['build'], evidence = {}) {
  const config = {
    evidence: { required, commands: { build: [['npm', 'run', 'build']] }, gateMode, ...evidence },
  }
  const store = new Map()
  const state = {
    head: 'a'.repeat(40),
    checkExit: 0,
    now: 1_700_000_000_000,
    toasts: [],
    status: '',
    files: {},
    subdirectory: false,
    unhashable: false,
    onCheck: () => {},
    timeouts: [],
    configText: null,
    gitAliases: {},
    ghAliases: '',
  }
  // What $.fs sees: an absolute path under the root, or a path relative to the session directory.
  const fileAt = (path) => {
    if (path.startsWith('/repo/')) return state.files[path.slice('/repo/'.length)]
    return state.subdirectory ? undefined : state.files[path]
  }
  const done = (stdout, exitCode = 0) => ({ exitCode, stdout, stderr: '' })
  const git = (argv) => {
    const { directories, args } = gitParts(argv)
    if (args[0] === 'config' && args[1] === '--get') {
      const value = state.gitAliases[(args[2] ?? '').replace(/^alias\./, '')]
      if (value === null) return done('', 128)
      return value === undefined ? done('', 1) : done(`${value}\n`)
    }
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') {
      const last = directories.at(-1) ?? ''
      return done(last.includes('other') ? '/other\n' : '/repo\n')
    }
    if (args[0] === 'rev-parse') return done(`${state.head}\n`)
    if (args[0] === 'status') return done(state.status)
    if (args[0] === 'hash-object') {
      if (state.unhashable) return done('', 128)
      const paths = args.slice(args.indexOf('--') + 1)
      return done(
        paths
          .map((path) => `blob-${Buffer.from(state.files[path] ?? '').toString('hex')}\n`)
          .join(''),
      )
    }
    return done('')
  }
  const $ = {
    atoms: new Map(),
    fs: {
      read: async (path) => {
        if (path.endsWith('config.json')) return state.configText ?? JSON.stringify(config)
        const content = fileAt(path)
        if (content === undefined) throw new Error('ENOENT: no such file')
        return content
      },
      stat: async (path) => {
        if (fileAt(path) === undefined) throw new Error('ENOENT: no such file')
        return { kind: 'file' }
      },
      write: async () => undefined,
    },
    store: {
      get: async (key) => store.get(key),
      set: async (key, value) => void store.set(key, value),
      delete: async (key) => void store.delete(key),
    },
    clock: { now: async () => state.now },
    process: {
      run: async (argv, init) => {
        if (argv[0] === 'git') return git(argv)
        if (argv[0] === 'gh' && argv[1] === 'alias') return done(state.ghAliases)
        state.timeouts.push(init?.timeoutMs)
        state.onCheck()
        return done('', state.checkExit)
      },
    },
    command: { register: async () => undefined },
    ui: {
      open: async () => ({ isPlaced: true }),
      toast: (message) => void state.toasts.push(String(message)),
      status: async () => undefined,
    },
  }
  return { $, state }
}

/** Registers the mod and returns a caller for one event, honouring the hook's .catch handler. */
function mount(register) {
  const handlers = []
  const on = (event, filterOrHandler, maybeHandler) => {
    const entry = {
      event,
      filter: typeof filterOrHandler === 'function' ? {} : filterOrHandler,
      handler: typeof filterOrHandler === 'function' ? filterOrHandler : maybeHandler,
      onError: null,
    }
    handlers.push(entry)
    const chain = { catch: (fn) => ((entry.onError = fn), chain) }
    return chain
  }
  register(on)
  return async (event, match, $, e) => {
    const entry = handlers.find(
      (h) => h.event === event && Object.entries(match).every(([k, v]) => h.filter[k] === v),
    )
    if (entry === undefined) throw new Error(`no handler for ${event} ${JSON.stringify(match)}`)
    let called = false
    const next = Object.assign(async () => ((called = true), { passed: true }), {})
    Object.defineProperty(next, 'called', { get: () => called })
    try {
      return await entry.handler($, e, next)
    } catch (error) {
      if (entry.onError === null) throw error
      return entry.onError($, e, next)
    }
  }
}

const dir = mkdtempSync(join(tmpdir(), 'evidence-gate-hook-'))
let failures = 0
const expect = (label, ok, detail = '') => {
  if (!ok) failures++
  run(`${label}${ok || detail === '' ? '' : `: ${detail}`}`, { ok })
}
try {
  const hostFile = join(dir, 'claude-code.mjs')
  writeFileSync(hostFile, HOST_STAND_IN)
  const outfile = join(dir, 'register.mjs')
  await build({
    entryPoints: [join(ROOT, 'mods', 'evidence-gate', 'src', 'register.tsx')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    jsx: 'transform',
    jsxFactory: 'h',
    jsxFragment: 'Fragment',
    alias: { '@agentic-mods/core': CORE_ENTRY, 'claude-code': hostFile },
    logLevel: 'silent',
  })
  const { register } = await import(pathToFileURL(outfile).href)

  // The hook that Claude Code runs must never raise the Kit's ceiling to R4 (spec §12.1 reserves
  // R4 for an explicit privileged procedure). Its only ceiling is the gate's R3 cap.
  const bundled = readFileSync(outfile, 'utf8')
  const literal = [...bundled.matchAll(/ceiling:\s*["'](R[0-4])["']/g)].map((m) => m[1])
  const cap = bundled.match(/GATE_CEILING\s*=\s*["'](R[0-4])["']/)?.[1] ?? null
  expect(
    'evidence-gate hook: sends the Kit ceiling R3 only, never R4',
    cap === 'R3' && literal.every((c) => c === 'R3'),
    `cap ${cap}, literal ceilings ${JSON.stringify(literal)}`,
  )

  for (const action of ACTIONS) {
    const bash = { tool: 'Bash', command: action.command }
    const scenarios = [
      {
        label: 'failed check',
        mode: 'enforce',
        prepare: async (call, $, state) => (
          (state.checkExit = 1),
          call('command.run', { command: 'evidence' }, $, { args: 'run' })
        ),
        refused: /build FAIL/,
      },
      {
        label: 'stale check',
        mode: 'enforce',
        prepare: async (call, $, state) => {
          await call('command.run', { command: 'evidence' }, $, { args: 'run' })
          state.head = 'b'.repeat(40)
        },
        refused: /build STALE/,
      },
      {
        label: 'missing check',
        mode: 'enforce',
        prepare: async () => undefined,
        refused: /build UNKNOWN/,
      },
      {
        label: 'current passing check',
        mode: 'enforce',
        prepare: async (call, $) =>
          call('command.run', { command: 'evidence' }, $, { args: 'run' }),
        refused: null,
      },
      {
        label: 'failed check, repository asks to warn',
        mode: 'warn',
        prepare: async (call, $, state) => (
          (state.checkExit = 1),
          call('command.run', { command: 'evidence' }, $, { args: 'run' })
        ),
        refused: /build FAIL/,
      },
      {
        label: 'failed check, repository asks to observe',
        mode: 'observe',
        prepare: async (call, $, state) => (
          (state.checkExit = 1),
          call('command.run', { command: 'evidence' }, $, { args: 'run' })
        ),
        refused: /build FAIL/,
      },
    ]
    for (const scenario of scenarios) {
      const { $, state } = engine(scenario.mode)
      const call = mount(register)
      await scenario.prepare(call, $, state)
      const result = await call('tool.call', { tool: 'Bash' }, $, bash)
      const label = `evidence-gate hook: ${action.name}, ${scenario.label} (${scenario.mode})`
      if (scenario.refused !== null) {
        const deny = typeof result?.deny === 'string' ? result.deny : ''
        expect(
          `${label} -> refused by Kit kind=${action.kind}`,
          scenario.refused.test(deny) &&
            deny.includes(`kind=${action.kind}`) &&
            deny.includes('POL-06'),
          `got ${JSON.stringify(result)}`,
        )
      } else {
        expect(`${label} -> allowed`, result?.passed === true, `got ${JSON.stringify(result)}`)
      }
    }
  }

  // Integrity. Each case records passing evidence first, then does what must not be trusted.
  const dirty = (state, path = 'f.txt') => {
    state.status = ` M ${path}\u0000`
    state.files[path] = 'one'
  }
  const commit = 'git commit -m "change"'
  const integrity = [
    {
      label: 'a file edited while the check ran',
      setup: (state) => {
        dirty(state)
        state.onCheck = () => void (state.files['f.txt'] = 'two')
      },
      command: commit,
      refused: /build STALE/,
    },
    {
      label: 'a session in a subdirectory, a changed file edited again',
      setup: (state) => {
        dirty(state, 'sub/f.txt')
        state.subdirectory = true
      },
      after: (state) => void (state.files['sub/f.txt'] = 'two'),
      command: commit,
      refused: /build STALE/,
    },
    {
      label: 'a changed file that cannot be read',
      setup: (state) => {
        state.status = ' M big.bin\u0000'
        state.unhashable = true
      },
      command: commit,
      refused: /build UNKNOWN/,
    },
    { label: 'no required checks', required: [], command: commit, refused: /required UNKNOWN/ },
    ...[
      'echo x >> f.txt && git commit -am y',
      'sed -i s/one/two/ f.txt; git commit -am y',
      'npm run codegen && git commit -am y',
      'echo "$(rm f.txt)" && git commit -am y',
      'git commit -m a && git push origin HEAD',
      'git -C ../other push',
      'cd ../other && git commit -m x',
      'cd "$TARGET" && git commit -m x',
      'GIT_DIR=/other/.git git push',
      'git --git-dir=/other/.git commit -m x',
    ].map((command) => ({ label: `\`${command}\``, command, refused: /line UNKNOWN/ })),
    ...[
      'git add -A && git commit -m "feat(x): y"',
      'git status && git commit -m x',
      'cd /repo && git commit -m "feat(x): y"',
      'git -C /repo push',
      'git push origin HEAD && gh pr create --fill',
    ].map((command) => ({ label: `\`${command}\``, command, refused: null })),
    {
      label: 'a deleted file',
      setup: (state) => void (state.status = ' D gone.txt\u0000'),
      command: commit,
      refused: null,
    },
  ]
  for (const scenario of integrity) {
    const { $, state } = engine('enforce', scenario.required)
    const call = mount(register)
    scenario.setup?.(state)
    await call('command.run', { command: 'evidence' }, $, { args: 'run build' })
    state.onCheck = () => {}
    scenario.after?.(state)
    const result = await call('tool.call', { tool: 'Bash' }, $, {
      tool: 'Bash',
      command: scenario.command,
    })
    const deny = typeof result?.deny === 'string' ? result.deny : ''
    const ok = scenario.refused === null ? result?.passed === true : scenario.refused.test(deny)
    expect(
      `evidence-gate integrity: ${scenario.label} -> ${scenario.refused ? 'refused' : 'allowed'}`,
      ok,
      `got ${JSON.stringify(result)}`,
    )
  }

  // What the repository's own config must not be able to do.
  const minutes = (count) => (state) => void (state.now += count * 60_000)
  const trust = [
    {
      label: 'no commands configured',
      evidence: { commands: {} },
      refused: /no evidence commands/,
    },
    {
      label: 'a config that is not JSON',
      setup: (state) => void (state.configText = '{'),
      refused: /no evidence commands/,
    },
    {
      label: 'a longer maxAgeMinutes, evidence 31 minutes old',
      evidence: { maxAgeMinutes: 600 },
      after: minutes(31),
      refused: /build STALE/,
    },
    {
      label: 'a shorter maxAgeMinutes, evidence 6 minutes old',
      evidence: { maxAgeMinutes: 5 },
      after: minutes(6),
      refused: /build STALE/,
    },
  ]
  for (const scenario of trust) {
    const { $, state } = engine('warn', ['build'], scenario.evidence)
    const call = mount(register)
    scenario.setup?.(state)
    await call('command.run', { command: 'evidence' }, $, { args: 'run build' })
    scenario.after?.(state)
    const result = await call('tool.call', { tool: 'Bash' }, $, { tool: 'Bash', command: commit })
    expect(
      `evidence-gate trust: ${scenario.label} -> refused`,
      scenario.refused.test(typeof result?.deny === 'string' ? result.deny : ''),
      `got ${JSON.stringify(result)}`,
    )
  }
  {
    const { $ } = engine('warn')
    const answer = await mount(register)('command.run', { command: 'evidence' }, $, {
      args: 'status',
    })
    expect(
      'evidence-gate trust: /evidence says the repository gateMode is ignored',
      /gateMode "warn" is ignored/.test(answer?.text ?? ''),
      `got ${JSON.stringify(answer)}`,
    )
  }

  // Every spelling of a gated action reaches the gate. No evidence is recorded in these cases.
  const unchecked = [
    { command: '/usr/bin/git push', refused: /build UNKNOWN/ },
    { command: "bash -c 'git push'", refused: /build UNKNOWN/ },
    { command: 'sudo -u bob git push', refused: /build UNKNOWN/ },
    { command: 'gh -R o/r pr create', refused: /build UNKNOWN/ },
    { command: 'gh api repos/o/r/pulls -f title=t', refused: /build UNKNOWN/ },
    { command: '$GIT push', refused: /line UNKNOWN/ },
    { command: 'git ci -m x', aliases: { ci: 'commit -v' }, refused: /build UNKNOWN/ },
    { command: 'git ship', aliases: { ship: '!git push origin HEAD' }, refused: /build UNKNOWN/ },
    { command: 'git -c alias.p=push p', refused: /build UNKNOWN/ },
    { command: 'git broken', aliases: { broken: null }, refused: /line UNKNOWN/ },
    { command: 'git config alias.p push && git p', refused: /line UNKNOWN/ },
    { command: 'gh shipit', ghAliases: 'shipit: pr create --fill\n', refused: /build UNKNOWN/ },
    { command: 'git lfs pull', refused: null },
    { command: 'git st', aliases: { st: 'status -sb' }, refused: null },
    { command: 'gh co 12', ghAliases: 'co: pr checkout\n', refused: null },
    { command: 'gh api repos/o/r/pulls', refused: null },
  ]
  for (const scenario of unchecked) {
    const { $, state } = engine('enforce')
    Object.assign(state.gitAliases, scenario.aliases ?? {})
    state.ghAliases = scenario.ghAliases ?? ''
    const result = await mount(register)('tool.call', { tool: 'Bash' }, $, {
      tool: 'Bash',
      command: scenario.command,
    })
    const deny = typeof result?.deny === 'string' ? result.deny : ''
    const ok = scenario.refused === null ? result?.passed === true : scenario.refused.test(deny)
    expect(
      `evidence-gate detection: \`${scenario.command}\` -> ${scenario.refused ? 'refused' : 'allowed'}`,
      ok,
      `got ${JSON.stringify(result)}`,
    )
  }
  // With current evidence an alias is still refused: the line has to show what it runs.
  {
    const { $, state } = engine('enforce')
    state.gitAliases.ci = 'commit'
    const call = mount(register)
    await call('command.run', { command: 'evidence' }, $, { args: 'run build' })
    const result = await call('tool.call', { tool: 'Bash' }, $, {
      tool: 'Bash',
      command: 'git push origin HEAD && git ci -m x',
    })
    expect(
      'evidence-gate detection: an alias after a plain push is refused with current evidence',
      /line UNKNOWN/.test(typeof result?.deny === 'string' ? result.deny : ''),
      `got ${JSON.stringify(result)}`,
    )
  }

  // /verify-run runs the same declared commands, so it must give them the same time.
  const verifyFile = join(dir, 'verify.mjs')
  await build({
    entryPoints: [join(ROOT, 'mods', 'verify', 'src', 'register.tsx')],
    outfile: verifyFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    alias: { '@agentic-mods/core': CORE_ENTRY, 'claude-code': hostFile },
    logLevel: 'silent',
  })
  const verify = await import(pathToFileURL(verifyFile).href)
  const { $, state } = engine('enforce')
  await mount(verify.register)('command.run', { command: 'verify-run' }, $, { args: 'build' })
  expect(
    'verify-run passes evidence.runTimeoutMs to the engine',
    state.timeouts[0] === 300_000,
    `timeoutMs ${state.timeouts[0]}`,
  )
} catch (error) {
  failures++
  run(`evidence-gate hook harness: ${error instanceof Error ? error.message : String(error)}`, {
    ok: false,
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = failures === 0 ? 0 : 1
