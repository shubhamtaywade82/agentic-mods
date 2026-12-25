/**
 * End to end: what mod-firewall's hooks let another mod do. Builds mods/mod-firewall/src/register.tsx
 * as the hook build does and drives it with a fake engine that names the calling mod.
 *
 * Two gaps are pinned here. A mod may not start a program through `$.process.spawn` (which also
 * carries `$.process.open` and `$.process.send`) that `$.process.run` would refuse, and it may not
 * write the files that configure the firewall and the other mods.
 *
 *   node packages/tooling/test-firewall-hook.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

/** A fake engine: the firewall config, a place for writes, and UI sinks. */
function engine(mode = 'enforce') {
  const config = { firewall: { mode, allowProcesses: ['git'], allowHosts: [] } }
  const state = { writes: [], toasts: [] }
  const $ = {
    fs: {
      read: async (path) => {
        if (path.endsWith('config.json')) return JSON.stringify(config)
        throw new Error('ENOENT: no such file')
      },
      write: async (path, text) => void state.writes.push({ path, text }),
    },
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
  return async (event, $, e, origin) => {
    const streams = event === 'process.spawn'
    const chunks = []
    let called = false
    const next = streams
      ? async function* () {
          called = true
          yield { stream: 'stdout', text: 'out' }
          return { code: 0 }
        }
      : async () => ((called = true), { passed: true })
    Object.defineProperty(next, 'called', { get: () => called })
    next.origin = { plugin: origin, tier: origin === 'engine' ? 'core' : 'user' }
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
    return { deny: result?.deny ?? null, passed: called, chunks }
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
    denied: false,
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
    const { $ } = engine(testCase.mode)
    const result = await dispatch(testCase.event, $, testCase.e, testCase.origin ?? 'rogue')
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
} catch (error) {
  failures++
  run(`mod-firewall hook harness: ${error instanceof Error ? error.message : String(error)}`, {
    ok: false,
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = failures === 0 ? 0 : 1
