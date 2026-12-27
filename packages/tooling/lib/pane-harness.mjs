/**
 * A stand-in engine for pane tests: state, a clock the test moves, panes, files and processes. A
 * drawing counts as redrawn only when a value it read was written, or the mod asked for a redraw,
 * which is how the engine decides it.
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT } from './repo.mjs'

const HOST_STAND_IN = `
export function atom(ref, initial) { return { ref, initial } }
export async function read($, a) { return $.state.get(a) }
export async function update($, a, fn) { return $.state.set(a, fn(await $.state.get(a))) }
`
export const CWD = '/repo'

/** A path as the engine resolves it: relative to the session's folder. */
const absolute = (path) => (path.startsWith('/') ? path : `${CWD}/${path}`)

globalThis.h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: children.flat(9),
})
globalThis.Fragment = 'Fragment'

/** What a drawn tree reads as, one line per row. */
function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node !== 'object') return String(node)
  const parts = node.children.map(textOf)
  return node.type === 'Box' && node.props.flexDirection !== 'row'
    ? parts.filter((part) => part !== '').join('\n')
    : parts.join(node.type === 'Box' ? ' ' : '')
}

/**
 * The stand-in engine. `isPlaced` answers `$.ui.open`; `kit` answers `$.process.run`; `times` holds
 * file times, `runs` the kit's saved runs, and a path in `files` with no time there reads as changed
 * at 0.
 */
function engine({
  files = {},
  isPlaced = true,
  stored = {},
  openFails = false,
  times = {},
  runs = [],
  kit = () => ({ exitCode: 127, stdout: '' }),
} = {}) {
  const state = new Map()
  const store = new Map(Object.entries(stored))
  let timers = []
  let now = 1_700_000_000_000
  let reading = null
  let isBroken = false
  /** Every op the mod makes for its own drawing fails while the engine is broken. */
  const op = () => {
    if (isBroken) throw new Error('the engine op failed')
  }
  let panes = []
  const seen = {
    runs: [],
    toasts: [],
    redraws: 0,
    work: 0,
    opens: [],
    logs: [],
    subscribed: new Set(),
  }
  const keyOf = (a) => `${a.ref.plugin}.${a.ref.key}`
  const settle = async () => {
    for (let i = 0; i < 40; i++) await setImmediate()
  }
  const $ = {
    seen,
    settle,
    breakOps: (value) => void (isBroken = value),
    /** What `$.agent.list()` answers; a test sets the statuses. */
    listed: [],
    timers: () => timers.length,
    /** The person closes the pane. */
    closePane: () => void (panes = []),
    /** The engine stops a module's repeating timers when it reloads the module. */
    dropTimers: () => void (timers = []),
    advance: async (ms) => {
      const end = now + ms
      for (;;) {
        const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
        if (due === undefined) break
        now = due.at
        due.at += due.ms
        due.fn()
        await settle()
      }
      now = end
    },
    drawing: async (draw) => {
      reading = new Set()
      const tree = await draw()
      seen.subscribed = reading
      reading = null
      return textOf(tree)
    },
    state: {
      get: async (a) => {
        op()
        seen.work++
        reading?.add(keyOf(a))
        return state.has(keyOf(a)) ? state.get(keyOf(a)) : a.initial
      },
      set: async (a, value) => {
        op()
        seen.work++
        if (seen.subscribed.has(keyOf(a))) seen.redraws++
        state.set(keyOf(a), JSON.parse(JSON.stringify(value)))
        return value
      },
    },
    clock: {
      now: async () => (op(), now),
      every: (ms, fn) => {
        op()
        const timer = { ms, fn, at: now + ms }
        timers.push(timer)
        return { cancel: () => void (timers = timers.filter((t) => t !== timer)) }
      },
    },
    agent: {
      async list() {
        op()
        return $.listed
      },
    },
    fs: {
      read: async (name) => {
        const path = absolute(name)
        if (path in files) return files[path]
        throw new Error('ENOENT')
      },
      stat: async (name) => {
        const path = absolute(name)
        if (path in times || path in files)
          return { kind: 'file', size: 1, mtimeMs: times[path] ?? 0 }
        throw new Error('ENOENT')
      },
      list: async (name) => {
        if (runs.length === 0 || !name.endsWith('/runs')) throw new Error('ENOENT')
        return runs.map((run) => ({ kind: 'dir', name: run, size: 0, mtimeMs: 0, isLink: false }))
      },
    },
    process: {
      run: async (argv) => {
        op()
        seen.runs.push(argv)
        return { stdout: '', stderr: '', exitCode: 0, ...(await kit(argv)) }
      },
    },
    store: {
      get: async (key) => store.get(key),
      set: async (key, value) => void store.set(key, value),
    },
    command: { register: async (spec) => void (seen.commands = [...(seen.commands ?? []), spec]) },
    ui: {
      toast: (text) => void seen.toasts.push(text),
      panes: async () => (op(), panes),
      invalidate: () => void (op(), seen.work++, seen.redraws++),
      log: (text, options) => void seen.logs.push({ text, to: options?.to }),
      resolve: () => ({ Box: 'Box', Text: 'Text' }),
      open: async (pane) => {
        seen.opens.push(pane)
        if (openFails) throw new Error('no surface')
        panes = [{ id: pane.id, title: pane.title, isShown: isPlaced, isFocused: false, isPlaced }]
        return { isPlaced }
      },
    },
  }
  return $
}

const dir = mkdtempSync(join(tmpdir(), 'live-panes-hook-'))
writeFileSync(join(dir, 'claude-code.mjs'), HOST_STAND_IN)
let loads = 0

/** A freshly evaluated copy of a mod, as a load or a hot reload gives the engine. */
async function load(mod) {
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
    alias: { '@agentic-mods/core': CORE_ENTRY, 'claude-code': join(dir, 'claude-code.mjs') },
    logLevel: 'silent',
  })
  const handlers = []
  const chain = { catch: () => chain }
  const { register } = await import(pathToFileURL(outfile).href)
  register((event, filter, handler) => {
    handlers.push(
      typeof filter === 'function'
        ? { event, filter: {}, handler: filter }
        : { event, filter, handler },
    )
    return chain
  })
  return (event, $, e, next = async () => ({})) => {
    const entry = handlers.find(
      (h) => h.event === event && Object.entries(h.filter).every(([k, v]) => e[k] === v),
    )
    return entry === undefined ? next(e) : entry.handler($, e, next)
  }
}

/** Removes the bundles this run built. */
export function dispose() {
  rmSync(dir, { recursive: true, force: true })
}

/** A session with one mod loaded, and the few things a test does to it. */
export async function session(mod, options) {
  const $ = engine(options)
  let call = await load(mod)
  await call('session.start', $, { cwd: CWD, surface: 'terminal', isInteractive: true })
  let ids = 0
  return {
    $,
    fire: (event, e = {}, next) => call(event, $, e, next),
    reload: async () => {
      $.dropTimers()
      call = await load(mod)
      await call('session.start', $, { cwd: CWD, surface: 'terminal', isInteractive: true })
    },
    /** Starts a tool call and leaves it running; the returned function ends it. */
    begin: async (e, result = { result: 'ok' }) => {
      let end
      const done = call('tool.call', $, { tool_use_id: `t${ids++}`, ...e }, () => {
        return new Promise((resolve, reject) => {
          end = () => (result instanceof Error ? reject(result) : resolve(result))
        })
      })
      await $.settle()
      return async () => {
        end()
        const answer = await done.catch((error) => error)
        await $.settle()
        return answer
      }
    },
    spawn: async (agentId, description, parentAgentId) => {
      await call(
        'agent.spawn',
        $,
        { subagentType: 'Explore', description, parentAgentId },
        async () => ({ agentId, model: 'm' }),
      )
      await $.settle()
    },
    pane: (bodyRows = 40, bodyColumns = 80) =>
      $.drawing(() =>
        call('ui.render', $, {
          component: 'Pane',
          requestId: mod,
          surface: 'terminal',
          props: { bodyColumns, scroll: { offset: 0, bodyRows } },
        }),
      ),
    band: () =>
      $.drawing(() =>
        call('ui.render', $, { component: 'AbovePrompt', props: {} }, async () => null),
      ),
  }
}
