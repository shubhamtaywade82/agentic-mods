/**
 * End to end: three behaviours a mod owes the rest of the session.
 *
 * A spinner hook adds to the suffix that is already there; it does not replace it.
 * The trace cancels only the tools of the agent whose turn completed.
 * tdd-conductor blocks production writes when `kit --version` stops answering while a Kit run is
 * active, or after the Kit had set lockdown. It does not fall back to the looser local rules.
 *
 *   node packages/tooling/test-mod-behaviour-hook.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

const HOST_STAND_IN = `
export function atom(key, initial) { return { key, initial } }
export async function read($, a) { return $.atoms?.get(a) ?? a.initial }
export async function update($, a, fn) { $.atoms?.set(a, fn(await read($, a))) }
`

/** A fake engine. `kit` answers the three Kit commands tdd-conductor runs. */
function engine({ kit = () => ({ exitCode: 127, stdout: '' }), runFiles = {}, store = new Map() } = {}) {
  let now = 1_700_000_000_000
  return {
    atoms: new Map(),
    tick: (ms) => void (now += ms),
    fs: {
      read: async (path) => {
        const name = path.split('/').pop()
        if (path.includes('feature-runs') && name in runFiles) return runFiles[name]
        throw new Error('ENOENT')
      },
      list: async (dir) => {
        if (!dir.endsWith('feature-runs')) throw new Error('ENOENT')
        return Object.keys(runFiles).map((name) => ({ kind: 'file', name }))
      },
      write: async () => undefined,
    },
    store: {
      get: async (key) => store.get(key),
      set: async (key, value) => void store.set(key, value),
      delete: async (key) => void store.delete(key),
    },
    clock: { now: async () => now, every: () => ({ cancel: () => undefined }) },
    process: { run: async (argv) => ({ stderr: '', ...kit(argv) }) },
    session: { usage: async () => ({ context: { tokens: 10, window: 100 } }) },
    command: { register: async () => undefined },
    ui: { toast: () => undefined, invalidate: () => undefined, open: async () => undefined },
  }
}

function mount(register) {
  const handlers = []
  const on = (event, filterOrHandler, maybeHandler) => {
    const bare = typeof filterOrHandler === 'function'
    handlers.push({
      event,
      filter: bare ? {} : filterOrHandler,
      handler: bare ? filterOrHandler : maybeHandler,
    })
    const chain = { catch: () => chain }
    return chain
  }
  register(on)
  return (event, $, e, next = async () => ({})) => {
    const entry = handlers.find(
      (h) => h.event === event && Object.entries(h.filter).every(([k, v]) => e[k] === v),
    )
    if (entry === undefined) throw new Error(`no handler for ${event}`)
    return entry.handler($, e, next)
  }
}

const dir = mkdtempSync(join(tmpdir(), 'mod-behaviour-hook-'))
let failures = 0
const expect = (label, ok, detail = '') => {
  if (!ok) failures++
  run(`${label}${ok || detail === '' ? '' : `: ${detail}`}`, { ok })
}

try {
  const hostFile = join(dir, 'claude-code.mjs')
  writeFileSync(hostFile, HOST_STAND_IN)
  let loads = 0
  const load = async (mod) => {
    const outfile = join(dir, `${mod}-${loads++}.mjs`)
    await build({
      entryPoints: [join(ROOT, 'mods', mod, 'src', 'register.tsx')],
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
    return mount((await import(pathToFileURL(outfile).href)).register)
  }

  // Spinner suffix.
  for (const mod of ['trace', 'mod-template']) {
    const call = await load(mod)
    let seen
    await call(
      'ui.render',
      engine(),
      { component: 'Spinner', props: { suffix: ' · other mod' } },
      async (e) => (seen = e.props.suffix),
    )
    expect(
      `spinner: ${mod} keeps the suffix already there`,
      typeof seen === 'string' && seen.startsWith(' · other mod') && seen.length > ' · other mod'.length,
      JSON.stringify(seen),
    )
  }

  // Trace: whose turn completed decides which open tools are cancelled.
  const openThenComplete = async (toolAgent, turnAgent) => {
    const call = await load('trace')
    const $ = engine()
    await call('session.start', $, {})
    let finish
    const running = call('tool.call', $, { tool: 'Bash', agentId: toolAgent }, () => {
      return new Promise((resolve) => (finish = resolve))
    })
    while (finish === undefined) await null
    await call('turn.complete', $, { agentId: turnAgent })
    const { text } = await call('command.run', $, { command: 'trace-summary' })
    finish({})
    await running
    return text
  }
  const survives = (text) => text.includes('tools; 2 running')
  for (const [label, toolAgent, turnAgent, expected] of [
    ['main turn leaves a subagent tool running', 'sub-1', undefined, true],
    ['unmapped subagent turn leaves a main tool running', undefined, 'sub-9', true],
    ['main turn cancels a main tool', undefined, undefined, false],
    ['subagent turn cancels its own tool', 'sub-9', 'sub-9', false],
  ]) {
    const text = await openThenComplete(toolAgent, turnAgent)
    expect(`trace: ${label}`, survives(text) === expected, text)
  }

  // tdd-conductor: a Kit that stops answering.
  const write = { tool: 'Write', file_path: '/repo/src/a.ts' }
  const broken = () => {
    throw new Error('kit timed out')
  }
  const answers = (mode) => (argv) => {
    if (argv[1] === '--version') return { exitCode: 0, stdout: '2.15.0\n' }
    if (argv[1] === 'tdd-gate') {
      const strictness = { mode, source: 'default', ignored: [] }
      const stdout = JSON.stringify({ schemaVersion: 1, strictness, governedRunActive: false })
      return { exitCode: 0, stdout }
    }
    return { exitCode: 1, stdout: '' }
  }
  const tryWrite = async (call, $) => (await call('tool.call', $, write, async () => ({ ok: true })))?.deny

  {
    const call = await load('tdd-conductor')
    const runFiles = { 'r1.json': JSON.stringify({ tasks: { t1: { phase: 'red' } } }) }
    const deny = await tryWrite(call, engine({ kit: broken, runFiles }))
    expect('tdd: kit --version fails with a run active -> write denied', /blocked/.test(deny ?? ''), deny)
  }
  {
    const call = await load('tdd-conductor')
    const deny = await tryWrite(call, engine({ kit: broken }))
    expect('tdd: kit --version fails with no run and no lockdown -> local rules', !/blocked/.test(deny ?? ''), deny)
  }
  for (const [label, mode, blocked] of [
    ['after the Kit set lockdown -> write denied', 'lockdown', true],
    ['after the Kit answered a looser mode -> local rules', 'enforced', false],
  ]) {
    const call = await load('tdd-conductor')
    const store = new Map()
    await tryWrite(call, engine({ kit: answers(mode), store }))
    const later = engine({ kit: broken, store })
    later.tick(3_600_000)
    const deny = await tryWrite(call, later)
    expect(`tdd: kit --version fails ${label}`, /blocked/.test(deny ?? '') === blocked, deny)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exit(failures === 0 ? 0 : 1)
