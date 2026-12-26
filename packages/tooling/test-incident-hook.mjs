/**
 * End to end: what an open incident does to Bash. Builds incident-timeline (and command-guard,
 * which depends on it) as the hook build does and drives them with a fake engine.
 *
 * The strict profile belongs to incident-timeline: it announces it, so it enforces it, whether or
 * not command-guard is installed. With both installed the person types one code, not two.
 *
 *   node packages/tooling/test-incident-hook.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

// `$.state` atoms as the engine offers them, one store per fake session.
const STATE_STUB = `
export const atom = (ref, initial) => ({ id: ref.plugin + '/' + ref.key, initial })
export const read = async ($, a) => ($.state.has(a.id) ? $.state.get(a.id) : a.initial)
export const update = async ($, a, change) => { $.state.set(a.id, change(await read($, a))) }
`

/** A fake engine. `answer` turns a question into what the person typed. */
function engine({ answer = () => 'no', askFails = false } = {}) {
  const seen = { questions: [] }
  const $ = {
    state: new Map(),
    fs: {
      read: async () => {
        throw new Error('ENOENT: no such file')
      },
      write: async () => undefined,
    },
    store: { get: async () => undefined, set: async () => undefined },
    ui: {
      toast: () => undefined,
      ask: async (question) => {
        seen.questions.push(question)
        if (askFails) throw new Error('nobody to ask')
        return answer(question)
      },
    },
    command: { register: async () => undefined },
  }
  return { $, seen }
}

/** Registers the mods in order; a tool call runs their hooks as one chain, as the engine does. */
function mount(registers) {
  const handlers = []
  const on = (event, filterOrHandler, maybeHandler) => {
    const filter = maybeHandler === undefined ? {} : filterOrHandler
    const entry = { event, filter, handler: maybeHandler ?? filterOrHandler, onError: null }
    handlers.push(entry)
    const chain = { catch: (fn) => ((entry.onError = fn), chain) }
    return chain
  }
  for (const register of registers) register(on)

  const matches = (entry, event, e) =>
    entry.event === event && Object.entries(entry.filter).every(([key, value]) => e[key] === value)

  return async (event, $, e) => {
    const chain = handlers.filter((entry) => matches(entry, event, e))
    let ran = false
    const step = async (index, input) => {
      const entry = chain[index]
      if (entry === undefined) return ((ran = true), { passed: true })
      let called = false
      const next = async (forwarded) => ((called = true), step(index + 1, forwarded))
      Object.defineProperty(next, 'called', { get: () => called })
      try {
        return await entry.handler($, input, next)
      } catch (error) {
        if (entry.onError === null) throw error
        return entry.onError($, input, next)
      }
    }
    const result = await step(0, e)
    return { result, deny: result?.deny ?? null, ran }
  }
}

const typedCode = (question) => /type ([0-9A-F]{6})/.exec(question)?.[1] ?? ''
const bash = (command) => ({ tool: 'Bash', command })

// `asked` counts typed-code questions; `ran` is whether the command reached the host.
const CASES = [
  {
    label: 'no incident: rm -rf passes',
    open: false,
    command: 'rm -rf build',
    asked: 0,
    ran: true,
  },
  { label: 'wrong code: rm -rf is refused', command: 'rm -rf build', asked: 1, ran: false },
  {
    label: 'right code: rm -rf runs',
    command: 'rm -rf build',
    answer: typedCode,
    asked: 1,
    ran: true,
  },
  {
    label: 'nobody to ask: refused',
    command: 'rm -rf build',
    askFails: true,
    asked: 1,
    ran: false,
  },
  { label: 'Kit-guarded release is held', command: 'npm publish', asked: 1, ran: false },
  { label: 'Kit-guarded migration is held', command: 'bin/rails db:migrate', asked: 1, ran: false },
  { label: 'a wrapped delete is held', command: 'sh -c "rm -rf /tmp/x"', asked: 1, ran: false },
  {
    label: 'always-block is refused without a question',
    command: 'dd if=/dev/zero of=/dev/sda',
    answer: typedCode,
    asked: 0,
    ran: false,
  },
  {
    label: 'Kit human-only stays refused',
    command: 'kit accept-changes',
    answer: typedCode,
    asked: 0,
    ran: false,
  },
  { label: 'an ordinary command runs', command: 'git status', asked: 0, ran: true },
  {
    label: 'after close, the hold ends',
    close: true,
    command: 'rm -rf build',
    asked: 0,
    ran: true,
  },
  {
    label: 'with command-guard too, one code is asked',
    mods: ['incident-timeline', 'command-guard'],
    command: 'rm -rf build',
    answer: typedCode,
    asked: 1,
    ran: true,
  },
]

const dir = mkdtempSync(join(tmpdir(), 'incident-hook-'))
let failures = 0
const expect = (label, ok, detail) => {
  if (!ok) failures++
  run(`incident strict profile: ${label}${ok ? '' : `: ${detail}`}`, { ok })
}
try {
  const stub = join(dir, 'claude-code.mjs')
  writeFileSync(stub, STATE_STUB)

  /** One bundle per mod set, so each case starts with fresh module state. */
  const load = async (mods) => {
    const entry = mods
      .map(
        (name, index) =>
          `export { register as register${index} } from ${JSON.stringify(join(ROOT, 'mods', name, 'src', 'register.tsx'))}`,
      )
      .join('\n')
    const outfile = join(dir, `${mods.join('+')}.mjs`)
    await build({
      stdin: { contents: entry, resolveDir: ROOT, loader: 'js' },
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      jsx: 'transform',
      jsxFactory: 'h',
      jsxFragment: 'Fragment',
      alias: { '@agentic-mods/core': CORE_ENTRY, 'claude-code': stub },
      logLevel: 'silent',
    })
    const module = await import(pathToFileURL(outfile).href)
    return mods.map((_name, index) => module[`register${index}`])
  }

  for (const testCase of CASES) {
    const dispatch = mount(await load(testCase.mods ?? ['incident-timeline']))
    const { $, seen } = engine(testCase)
    const incident = (args) =>
      dispatch('command.run', $, { command: 'incident', args, origin: { kind: 'composer' } })
    if (testCase.open !== false) await incident('open inc-1 outage')
    if (testCase.close) await incident('close')
    const outcome = await dispatch('tool.call', $, bash(testCase.command))
    const ok =
      seen.questions.length === testCase.asked &&
      outcome.ran === testCase.ran &&
      (outcome.deny === null) === testCase.ran
    expect(
      testCase.label,
      ok,
      `asked ${seen.questions.length}, ran ${outcome.ran}, deny ${JSON.stringify(outcome.deny)}`,
    )
  }
} catch (error) {
  failures++
  run(`incident hook harness: ${error instanceof Error ? error.message : String(error)}`, {
    ok: false,
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = failures === 0 ? 0 : 1
