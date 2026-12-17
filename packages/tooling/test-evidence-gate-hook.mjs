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

/** A fake engine: config, store, clock, git and check processes, UI sinks. */
function engine(gateMode) {
  const config = {
    evidence: { required: ['build'], commands: { build: [['npm', 'run', 'build']] }, gateMode },
  }
  const store = new Map()
  const state = { head: 'a'.repeat(40), checkExit: 0, now: 1_700_000_000_000, toasts: [] }
  const $ = {
    atoms: new Map(),
    fs: {
      read: async (path) => {
        if (path.endsWith('config.json')) return JSON.stringify(config)
        throw new Error('ENOENT: no such file')
      },
      stat: async () => {
        throw new Error('ENOENT: no such file')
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
      run: async (argv) => {
        if (argv[0] === 'git' && argv[1] === 'rev-parse')
          return { exitCode: 0, stdout: `${state.head}\n`, stderr: '' }
        if (argv[0] === 'git' && argv[1] === 'status')
          return { exitCode: 0, stdout: '', stderr: '' }
        return { exitCode: state.checkExit, stdout: '', stderr: '' }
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
        label: 'failed check in warn mode',
        mode: 'warn',
        prepare: async (call, $, state) => (
          (state.checkExit = 1),
          call('command.run', { command: 'evidence' }, $, { args: 'run' })
        ),
        refused: null,
        warned: /needs current evidence/,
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
        const passed = result?.passed === true
        const warnedOk =
          scenario.warned === undefined ||
          state.toasts.some((t) => scenario.warned.test(t) && t.includes(`kind=${action.kind}`))
        expect(
          `${label} -> ${scenario.warned ? 'warned, not refused' : 'allowed'}`,
          passed && warnedOk,
          `got ${JSON.stringify(result)}, toasts ${JSON.stringify(state.toasts)}`,
        )
      }
    }
  }
} catch (error) {
  failures++
  run(`evidence-gate hook harness: ${error instanceof Error ? error.message : String(error)}`, {
    ok: false,
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = failures === 0 ? 0 : 1
