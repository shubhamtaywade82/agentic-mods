/**
 * End to end: two ways a guard could be stepped around.
 *
 * guardian redacts secrets from a tool's result. When the redaction itself fails, the result is
 * withheld, not passed on as it was.
 *
 * A mod command that loosens a gate or settles a finding runs only when the person typed it, here or
 * over the bridge. Another mod, the SDK or a scheduled run is refused and nothing is written.
 *
 *   node packages/tooling/test-guard-integrity-hook.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

const HOST_STAND_IN = `
export function atom(key, initial) { return { key, initial } }
export async function read($, a) { return $.atoms.has(a) ? $.atoms.get(a) : a.initial }
export async function update($, a, fn) { $.writes.push('atom'); $.atoms.set(a, fn(await read($, a))) }
`

/** A fake engine that notes every write. `files` answers reads by the path's last name. */
function engine(files = {}) {
  const store = new Map()
  const $ = {
    atoms: new Map(),
    writes: [],
    fs: {
      read: async (path) => {
        const name = path.split('/').pop()
        if (name in files) return files[name]
        throw new Error('ENOENT: no such file')
      },
      write: async (path) => void $.writes.push(path),
      stat: async (path) => {
        if (path.split('/').pop() in files) return { kind: 'file' }
        throw new Error('ENOENT: no such file')
      },
      exists: async () => false,
    },
    store: {
      get: async (key) => store.get(key),
      set: async (key, value) => void ($.writes.push(`store:${key}`), store.set(key, value)),
      delete: async (key) => void store.delete(key),
    },
    clock: { now: async () => 1_700_000_000_000 },
    process: { run: async () => ({ exitCode: 0, stdout: '', stderr: '' }) },
    command: { register: async () => undefined },
    ui: { toast: () => undefined, open: async () => ({ isPlaced: true }), status: () => undefined },
  }
  return $
}

/** Registers a mod and returns a caller for one event, honouring the hook's .catch handler. */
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
  // Runs the first registration for the event that matches: the unfiltered one when asked for.
  return async (event, filter, $, e, answer = { passed: true }) => {
    const entry = handlers.find(
      (h) =>
        h.event === event &&
        Object.keys(h.filter).length === Object.keys(filter).length &&
        Object.entries(filter).every(([key, value]) => h.filter[key] === value),
    )
    if (entry === undefined) throw new Error(`no handler for ${event} ${JSON.stringify(filter)}`)
    let called = false
    const next = Object.assign(async () => ((called = true), answer), {})
    Object.defineProperty(next, 'called', { get: () => called })
    try {
      return await entry.handler($, e, next)
    } catch (error) {
      if (entry.onError === null) throw error
      return entry.onError($, e, next)
    }
  }
}

const finding = JSON.stringify([{ id: 'F-1', title: 't', severity: 'high', status: 'open' }])
const source = { 'a.ts': 'export const a = 1' }
const layered = {
  'config.json': JSON.stringify({
    architecture: { layers: [{ name: 'app', paths: ['src/**'], mayDependOn: [] }] },
  }),
}

/** [mod, command, args, files, atoms opened first] */
const RELAXING = [
  ['tdd-conductor', 'tdd-cycle', 'exception spike'],
  ['change-contract', 'contract', 'allow **'],
  ['change-contract', 'contract', 'mode observe'],
  ['change-contract', 'contract', 'close'],
  ['review-tracker', 'finding', 'set F-1 reject not real', { 'findings.json': finding }],
  ['review-tracker', 'finding', 'set F-1 defer later', { 'findings.json': finding }],
  ['review-tracker', 'finding', 'set F-1 verify ran it', { 'findings.json': finding }],
  ['incident-timeline', 'incident', 'close', {}, 'open inc-1 outage'],
  ['learning-ledger', 'lesson', 'approve L-1'],
  ['change-planner', 'change-plan', 'contract', { 'plan.json': '{"files":[],"tests":[]}' }],
  ['behavior-lock', 'lock', 'capture api src/a.ts', { 'api.json': '{"files":{}}', ...source }],
  [
    'architecture-guard',
    'architecture',
    'scan',
    { ...layered, 'architecture-baseline.json': '{"violations":[]}' },
  ],
]

/** Commands anyone may run: they read, record or tighten. */
const HARMLESS = [
  ['change-contract', 'contract', 'forbid secrets/**'],
  ['change-contract', 'contract', 'mode enforce'],
  ['incident-timeline', 'incident', 'open inc-2 outage'],
  ['review-tracker', 'finding', 'add high leak'],
  ['behavior-lock', 'lock', 'capture first src/a.ts', source],
  ['architecture-guard', 'architecture', 'scan', layered],
]

const REFUSED = /only you can run/
const dir = mkdtempSync(join(tmpdir(), 'guard-integrity-hook-'))
let failures = 0
const expect = (label, ok, detail = '') => {
  if (!ok) failures++
  run(`${label}${ok || detail === '' ? '' : `: ${detail}`}`, { ok })
}
try {
  const hostFile = join(dir, 'claude-code.mjs')
  writeFileSync(hostFile, HOST_STAND_IN)
  const registers = new Map()
  const load = async (mod) => {
    if (!registers.has(mod)) {
      const outfile = join(dir, `${mod}.mjs`)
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
      registers.set(mod, (await import(pathToFileURL(outfile).href)).register)
    }
    return mount(registers.get(mod))
  }
  const command = (name, args, kind) => ({ command: name, args, origin: { kind } })

  for (const [mod, name, args, files, first] of RELAXING) {
    for (const kind of ['plugin', 'sdk', 'composer', 'bridge']) {
      const call = await load(mod)
      const $ = engine(files)
      const match = { command: name }
      if (first !== undefined) await call('command.run', match, $, command(name, first, 'composer'))
      $.writes.length = 0
      const answer = await call('command.run', match, $, command(name, args, kind))
      const typed = kind === 'composer' || kind === 'bridge'
      const refused = REFUSED.test(answer?.text ?? '')
      expect(
        `guard integrity: /${name} ${args} from ${kind} -> ${typed ? 'runs' : 'refused'}`,
        typed ? !refused : refused && $.writes.length === 0,
        `text ${JSON.stringify(answer?.text)}, writes ${JSON.stringify($.writes)}`,
      )
    }
  }
  for (const [mod, name, args, files] of HARMLESS) {
    const call = await load(mod)
    const answer = await call(
      'command.run',
      { command: name },
      engine(files),
      command(name, args, 'plugin'),
    )
    expect(
      `guard integrity: /${name} ${args} from plugin -> runs`,
      !REFUSED.test(answer?.text ?? ''),
      `text ${JSON.stringify(answer?.text)}`,
    )
  }

  const guardian = await load('guardian')
  const secret = `ghp_${'a'.repeat(36)}`
  const redacted = await guardian('tool.call', {}, engine(), { tool: 'Read' }, { result: secret })
  expect(
    'guard integrity: guardian redacts a secret in a result',
    typeof redacted?.result === 'string' && !redacted.result.includes(secret),
    `got ${JSON.stringify(redacted)}`,
  )
  const unreadable = {
    get stdout() {
      throw new Error('cannot read')
    },
    stderr: secret,
  }
  let withheld
  try {
    withheld = await guardian('tool.call', {}, engine(), { tool: 'Bash' }, { result: unreadable })
  } catch (error) {
    // A hook that throws is skipped by the engine, which keeps the unredacted result.
    withheld = { threw: error.message }
  }
  expect(
    'guard integrity: a result guardian cannot check is withheld',
    typeof withheld?.deny === 'string',
    `got ${JSON.stringify(withheld)}`,
  )
} catch (error) {
  failures++
  run(`guard integrity hook harness: ${error instanceof Error ? error.message : String(error)}`, {
    ok: false,
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = failures === 0 ? 0 : 1
