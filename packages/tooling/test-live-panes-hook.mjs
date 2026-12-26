/**
 * End to end: the mission-control and trace panes are live.
 *
 * The mods run against a stand-in engine with a clock the test moves. A drawing counts as redrawn
 * only when a value it read was written, or the mod asked for a redraw, which is how the engine
 * decides it. So a pane that never draws the running state, or a clock that never ticks, fails here.
 *
 *   node packages/tooling/test-live-panes-hook.mjs [mission-control|trace]
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

const HOST_STAND_IN = `
export function atom(ref, initial) { return { ref, initial } }
export async function read($, a) { return $.state.get(a) }
export async function update($, a, fn) { return $.state.set(a, fn(await $.state.get(a))) }
`
const CWD = '/repo'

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

/** A stand-in engine: state, a clock the test moves, panes, files. `isPlaced` answers `$.ui.open`. */
function engine({ files = {}, isPlaced = true, stored = {}, openFails = false } = {}) {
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
  const seen = { redraws: 0, work: 0, opens: [], logs: [], subscribed: new Set() }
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
      read: async (path) => {
        if (path in files) return files[path]
        throw new Error('ENOENT')
      },
    },
    store: {
      get: async (key) => store.get(key),
      set: async (key, value) => void store.set(key, value),
    },
    command: { register: async (spec) => void (seen.commands = [...(seen.commands ?? []), spec]) },
    ui: {
      toast: () => undefined,
      invalidate: () => void (op(), seen.work++, seen.redraws++),
      log: (text, options) => void seen.logs.push({ text, to: options?.to }),
      resolve: () => ({ Box: 'Box', Text: 'Text' }),
      open: async (pane) => {
        seen.opens.push(pane)
        if (openFails) throw new Error('no surface')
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

/** A session with one mod loaded, and the few things a test does to it. */
async function session(mod, options) {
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
    pane: (bodyRows = 40) =>
      $.drawing(() =>
        call('ui.render', $, {
          component: 'Pane',
          requestId: mod,
          surface: 'terminal',
          props: { bodyColumns: 80, scroll: { offset: 0, bodyRows } },
        }),
      ),
    band: () =>
      $.drawing(() =>
        call('ui.render', $, { component: 'AbovePrompt', props: {} }, async () => null),
      ),
  }
}

const failures = []
const only = process.argv[2]

async function test(mod, label, body) {
  if (only !== undefined && only !== mod) return
  const problems = []
  const check = (ok, detail) => ok || problems.push(detail)
  try {
    await body(check)
  } catch (error) {
    problems.push(`threw ${error instanceof Error ? error.message : String(error)}`)
  }
  if (problems.length > 0) failures.push(label)
  run(`${mod}: ${label}${problems.map((p) => `\n       ${p}`).join('')}`, {
    ok: problems.length === 0,
  })
}
const has = (text, pattern) => pattern.test(text)
const show = (text) => `drew:\n${text.replace(/^/gm, '         ')}`

const TOKEN = `ghp_${'a1B2'.repeat(9)}`

/** Fails every engine op before, during and after a call: its own answer still comes back, once. */
async function leavesCallsAlone(mod, check) {
  const outcomes = { result: { result: 'ok' }, refusal: { deny: 'no' }, error: new Error('boom') }
  for (const [name, outcome] of Object.entries(outcomes))
    for (const phase of ['before', 'after', 'before and after']) {
      const s = await session(mod)
      let runs = 0
      s.$.breakOps(phase !== 'after')
      const got = await s
        .fire(
          'tool.call',
          { tool_use_id: 't', tool: 'Read', file_path: `${CWD}/a.md` },
          async () => {
            runs++
            s.$.breakOps(phase !== 'before')
            if (outcome instanceof Error) throw outcome
            return outcome
          },
        )
        .catch((error) => error)
      check(got === outcome, `${name}, fails ${phase}: answered ${got?.message ?? 'another value'}`)
      check(runs === 1, `${name}, fails ${phase}: the call ran ${runs} times`)
      check(
        s.$.seen.logs.length > 0 && s.$.seen.logs.every((line) => line.to === 'debug'),
        `${name}, fails ${phase}: ${s.$.seen.logs.length} lines in the debug log`,
      )
    }
}

const mission = (label, body) => test('mission-control', label, body)
const trace = (label, body) => test('trace', label, body)

try {
  await mission('a main-agent call is drawn while it runs', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'fix the login bug', turnId: '1' })
    await s.pane()
    const before = s.$.seen.redraws
    const end = await s.begin({ tool: 'Bash', command: 'npm test' })
    const text = await s.pane()
    check(has(text, /● main: fix the login bug/), `no main row; ${show(text)}`)
    check(has(text, /● Bash: npm test/), `no running call; ${show(text)}`)
    check(s.$.seen.redraws > before, 'the pane was not redrawn when the call started')
    await end()
  })

  await mission('the running time ticks with no event', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    const end = await s.begin({ tool: 'Bash', command: 'npm test' })
    check(has(await s.pane(), /Bash: npm test +0s/), 'does not start at 0s')
    const before = s.$.seen.redraws
    await s.$.advance(3000)
    check(s.$.seen.redraws - before === 3, `${s.$.seen.redraws - before} redraws in 3 seconds`)
    check(has(await s.pane(), /Bash: npm test +3s/), show(await s.pane()))
    await end()
  })

  await mission(
    'a finished, a failed and a refused call say so and keep their time',
    async (check) => {
      const s = await session('mission-control')
      await s.fire('turn.start', { text: 'go', turnId: '1' })
      const good = await s.begin({ tool: 'Bash', command: 'ls' })
      const bad = await s.begin({ tool: 'Bash', command: 'false' }, { isError: true, result: 'x' })
      const refused = await s.begin({ tool: 'Bash', command: 'rm' }, { deny: 'no' })
      const thrown = await s.begin({ tool: 'Bash', command: 'boom' }, new Error('boom'))
      await s.$.advance(2000)
      for (const end of [good, bad, refused]) await end()
      check((await thrown()).message === 'boom', 'the error did not reach the caller')
      await s.$.advance(5000)
      const text = await s.pane()
      check(has(text, /✓ Bash: ls +2\.0s/), show(text))
      for (const name of ['false', 'rm', 'boom'])
        check(
          has(text, new RegExp(`✗ Bash: ${name} +2\\.0s`)),
          `${name} is not failed; ${show(text)}`,
        )
    },
  )

  await mission('the clock rests when nothing runs', async (check) => {
    const s = await session('mission-control')
    check(s.$.timers() === 0, 'a timer runs before any work')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    await (
      await s.begin({ tool: 'Bash', command: 'ls' })
    )()
    check(s.$.timers() === 1, `${s.$.timers()} timers while the turn runs`)
    await s.fire('turn.complete', { reason: 'answer', turnId: '1' })
    await s.$.advance(2000)
    const { work, redraws } = s.$.seen
    await s.$.advance(600_000)
    check(s.$.timers() === 0, `${s.$.timers()} timers left when idle`)
    check(s.$.seen.work === work && s.$.seen.redraws === redraws, 'work was done while idle')
    await s.fire('turn.start', { text: 'again', turnId: '2' })
    await s.pane()
    const before = s.$.seen.redraws
    await s.$.advance(2000)
    check(s.$.seen.redraws - before === 2, 'the clock did not start again with the next turn')
  })

  await mission('a reload keeps the picture and one clock', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    const end = await s.begin({ tool: 'Bash', command: 'npm test' })
    await s.reload()
    check(s.$.timers() === 1, `${s.$.timers()} timers after a reload`)
    await s.fire('session.start', { cwd: CWD })
    check(s.$.timers() === 1, `${s.$.timers()} timers after session.start fired again`)
    await s.$.advance(4000)
    check(has(await s.pane(), /● Bash: npm test +4s/), show(await s.pane()))
    await end()
    check(
      has(await s.pane(), /✓ Bash: npm test +4\.0s/),
      `the call from before the reload never closed; ${show(await s.pane())}`,
    )
  })

  await mission('subagents and their calls nest under whoever started them', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    await s.spawn('a1', 'find callers')
    await s.spawn('a2', 'read tests', 'a1')
    const end = await s.begin({ tool: 'Grep', pattern: 'login(', agentId: 'a2' })
    const text = await s.pane()
    check(has(text, /└─ +● Explore: find callers/), show(text))
    check(has(text, / {3}└─ +● Explore: read tests/), show(text))
    check(has(text, / {6}└─ +● Grep: login\(/), show(text))
    await end()
  })

  await mission('a background agent outlives the turn, then rests', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    await s.spawn('a1', 'long job')
    const mine = await s.begin({ tool: 'Bash', command: 'mine' })
    const theirs = await s.begin({ tool: 'Bash', command: 'theirs', agentId: 'a1' })
    await s.fire('turn.start', { text: 'long job', turnId: 'x', agentId: 'a1' })
    await s.fire('turn.complete', { reason: 'answer', turnId: '1' })
    await s.$.advance(3000)
    let text = await s.pane()
    check(has(text, /✓ main: go/), `the subagent's turn replaced main's; ${show(text)}`)
    check(has(text, /⊘ Bash: mine/), `main's open call was not closed; ${show(text)}`)
    check(has(text, /● Bash: theirs +3s/), show(text))
    await s.fire('turn.start', { text: 'next', turnId: '2' })
    text = await s.pane()
    check(has(text, /● Explore: long job/) && !has(text, /Bash: mine/), show(text))
    await theirs()
    await s.fire('turn.complete', { reason: 'aborted', turnId: 'x', agentId: 'a1' })
    check(has(await s.pane(), /⊘ Explore: long job/), show(await s.pane()))
    await s.fire('turn.complete', { reason: 'answer', turnId: '2' })
    await s.$.advance(2000)
    check(s.$.timers() === 0, 'the clock still runs after the agent ended')
    await mine()
  })

  await mission('a resumed agent runs again on its own row', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    await s.spawn('a1', 'first')
    await s.fire('turn.complete', { reason: 'answer', turnId: 'x', agentId: 'a1' })
    check(has(await s.pane(), /✓ Explore: first/), show(await s.pane()))
    await s.fire('turn.start', { text: 'more', turnId: 'y', agentId: 'a1' })
    const text = await s.pane()
    check(has(text, /● Explore: first/) && text.match(/Explore: first/g).length === 1, show(text))
  })

  await mission('files say reading now, editing now, read and changed', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    const reading = await s.begin({ tool: 'Read', file_path: `${CWD}/docs/a.md` })
    const editing = await s.begin({ tool: 'Edit', file_path: `${CWD}/docs/b.md` })
    let text = await s.pane()
    check(has(text, /a\.md +reading now/), show(text))
    check(has(text, /b\.md +editing now/), show(text))
    await reading()
    await editing()
    const refused = await s.begin({ tool: 'Read', file_path: `${CWD}/.env` }, { deny: 'secret' })
    await refused()
    text = await s.pane()
    check(has(text, /a\.md +read\b(?!ing)/), show(text))
    check(has(text, /✓ .*b\.md +changed/), show(text))
    check(!has(text, /\.env +(read|changed)/), `a refused read counts as read; ${show(text)}`)
    check(has(text, /2 files · 1 changed/), show(text))
  })

  await mission('a file hangs under the file that imports it', async (check) => {
    const s = await session('mission-control', {
      files: {
        [`${CWD}/src/login.ts`]: "import { start } from './auth/session'\n",
        [`${CWD}/src/auth/session.ts`]: 'export const start = 1\n',
        [`${CWD}/app/models/user.rb`]: 'class User\nend\n',
        [`${CWD}/app/services/signup.rb`]: 'class Signup\n  User.new\nend\n',
      },
    })
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    for (const file of [
      'src/auth/session.ts',
      'src/login.ts',
      'app/services/signup.rb',
      'app/models/user.rb',
    ])
      await (
        await s.begin({ tool: 'Read', file_path: `${CWD}/${file}` })
      )()
    const text = await s.pane()
    check(has(text, /login\.ts.*\n.*└─▶ .*session\.ts/), show(text))
    check(has(text, /signup\.rb.*\n.*└─▶ .*user\.rb/), show(text))
  })

  await mission('a long turn still fits the pane, running work included', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    const old = await s.begin({ tool: 'Bash', command: 'server' })
    for (let i = 0; i < 80; i++)
      await (
        await s.begin({ tool: 'Read', file_path: `${CWD}/f${i}.md` })
      )()
    const text = await s.pane(24)
    check(text.split('\n').length <= 24, `${text.split('\n').length} rows in a 24-row pane`)
    check(has(text, /● Bash: server/), `the running call scrolled away; ${show(text)}`)
    check(has(text, /f79\.md/), show(text))
    check(has(text, /\d+ earlier/), `nothing says rows are left out; ${show(text)}`)
    await old()
  })

  await mission('opens by itself once, at the first real work, without focus', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'hello', turnId: '1' })
    await s.$.settle()
    check(s.$.seen.opens.length === 0, 'opened for a turn that did no work')
    await (
      await s.begin({ tool: 'Bash', command: 'ls' })
    )()
    check(s.$.seen.opens.length === 1, `opened ${s.$.seen.opens.length} times`)
    check(s.$.seen.opens[0]?.id === 'mission-control', 'opened another pane')
    check(!('focus' in (s.$.seen.opens[0] ?? {})), 'took focus')
    // The person closes it: nothing tells the mod to open it again.
    await (
      await s.begin({ tool: 'Bash', command: 'ls' })
    )()
    await s.fire('turn.start', { text: 'more', turnId: '2' })
    await s.spawn('a1', 'job')
    await s.reload()
    await (
      await s.begin({ tool: 'Bash', command: 'ls' })
    )()
    check(s.$.seen.opens.length === 1, 'opened again after the person closed it')
    await s.fire('command.run', { command: 'subagents', args: '' })
    check(s.$.seen.opens.length === 2, '/subagents did not open it')
    const early = await session('mission-control')
    await early.fire('command.run', { command: 'subagents', args: '' })
    await (
      await early.begin({ tool: 'Bash', command: 'ls' })
    )()
    check(early.$.seen.opens.length === 1, 'opened again after the person had opened it')
  })

  await mission('/subagents off keeps it closed, and auto turns it back on', async (check) => {
    const s = await session('mission-control')
    const off = await s.fire('command.run', { command: 'subagents', args: 'off' })
    check(/off|by itself/i.test(off.text) && s.$.seen.opens.length === 0, 'off opened the pane')
    await (
      await s.begin({ tool: 'Bash', command: 'ls' })
    )()
    await s.spawn('a1', 'job')
    check(s.$.seen.opens.length === 0, 'opened although it is off')
    const later = await session('mission-control', { stored: { open: 'off' } })
    await (
      await later.begin({ tool: 'Bash', command: 'ls' })
    )()
    check(later.$.seen.opens.length === 0, 'a later session forgot the choice')
    await s.fire('command.run', { command: 'subagents', args: 'auto' })
    await (
      await s.begin({ tool: 'Bash', command: 'ls' })
    )()
    check(s.$.seen.opens.length === 1, 'auto did not turn it back on')
    const usage = await s.fire('command.run', { command: 'subagents', args: 'nope' })
    check(/usage/i.test(usage.text), `an unknown word answered: ${usage.text}`)
  })

  await mission('the band stands in when the pane has no room', async (check) => {
    const narrow = await session('mission-control', { isPlaced: false })
    await narrow.fire('turn.start', { text: 'go', turnId: '1' })
    const end = await narrow.begin({ tool: 'Bash', command: 'npm test' })
    const text = await narrow.band()
    check(has(text, /Bash: npm test/) && has(text, /\/subagents/), `band: ${text}`)
    await narrow.$.advance(2000)
    check(has(await narrow.band(), /2s/), `band does not tick: ${await narrow.band()}`)
    await end()
    await narrow.fire('turn.complete', { reason: 'answer', turnId: '1' })
    check((await narrow.band()) === '', 'the band stays when idle')
    const wide = await session('mission-control')
    await wide.fire('turn.start', { text: 'go', turnId: '1' })
    const other = await wide.begin({ tool: 'Bash', command: 'npm test' })
    check((await wide.band()) === '', 'the band repeats what the open pane shows')
    await other()
  })

  await mission('a pane that cannot open never touches the tool call', async (check) => {
    const s = await session('mission-control', { openFails: true })
    const answer = await (await s.begin({ tool: 'Bash', command: 'ls' }))()
    check(answer.result === 'ok', JSON.stringify(answer))
  })

  await mission('a failure in the pane never touches a tool call', (check) =>
    leavesCallsAlone('mission-control', check),
  )

  await mission('a failure in the pane never touches a turn or a subagent', async (check) => {
    const s = await session('mission-control')
    s.$.breakOps(true)
    for (const [event, e, answer] of [
      ['turn.start', { text: 'go', turnId: '1' }, { turnId: '1' }],
      ['agent.spawn', { subagentType: 'Explore', description: 'x' }, { agentId: 'a1', model: 'm' }],
      ['agent.report', { agentId: 'a1', status: 'completed', text: 'done' }, { text: 'done' }],
      ['turn.complete', { reason: 'answer', turnId: '1' }, { text: 'bye' }],
    ]) {
      let runs = 0
      const got = await s
        .fire(event, e, async () => (runs++, answer))
        .catch((error) => error.message)
      check(got === answer && runs === 1, `${event}: ran ${runs} times, answered ${show(`${got}`)}`)
    }
  })

  await mission('a subagent whose end never arrived stops the clock', async (check) => {
    for (const [status, glyph] of [
      ['completed', '✓'],
      ['idle', '✓'],
      ['failed', '✗'],
      ['killed', '⊘'],
    ]) {
      const s = await session('mission-control')
      await s.fire('turn.start', { text: 'go', turnId: '1' })
      await s.spawn('a1', 'job')
      s.$.listed = [{ id: 'a1', status: 'running' }]
      await s.fire('turn.complete', { reason: 'answer', turnId: '1' })
      await s.$.advance(5000)
      check(s.$.timers() === 1, 'the clock stopped while the agent worked')
      // Its report is lost: the engine lists it as ended, and no event says so.
      s.$.listed = [{ id: 'a1', status }]
      await s.reload()
      await s.$.advance(3000)
      const text = await s.pane()
      check(has(text, new RegExp(`${glyph} Explore: job`)), `${status}: ${show(text)}`)
      check(s.$.timers() === 0, `${status}: the clock still runs`)
    }
  })

  await mission('a subagent that works for hours keeps running', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    await s.spawn('a1', 'long job')
    await s.fire('turn.complete', { reason: 'answer', turnId: '1' })
    s.$.listed = [{ id: 'a1', status: 'running' }]
    await s.$.advance(3_600_000)
    s.$.listed = [{ id: 'a1', status: 'waiting' }]
    await s.$.advance(3_600_000)
    const text = await s.pane()
    check(has(text, /● Explore: long job +120m 00s/), show(text))
    check(s.$.timers() === 1, 'the clock stopped')
  })

  await mission('an agent the engine does not list is never called finished', async (check) => {
    // A workflow's agent runs without being listed, so a missing entry proves nothing.
    const s = await session('mission-control')
    await s.fire('turn.start', { text: 'go', turnId: '1' })
    await s.spawn('w1', 'workflow step')
    await s.fire('turn.complete', { reason: 'answer', turnId: '1' })
    await s.$.advance(5000)
    check(s.$.timers() === 0, 'the clock runs with nothing known to run')
    check(has(await s.pane(), /● Explore: workflow step/), show(await s.pane()))
    const end = await s.begin({ tool: 'Bash', command: 'ls', agentId: 'w1' })
    await s.$.advance(3000)
    check(
      has(await s.pane(), /● Bash: ls +3s/),
      `its next call does not tick; ${show(await s.pane())}`,
    )
    await end()
  })

  await mission('no row shows a token', async (check) => {
    const s = await session('mission-control')
    await s.fire('turn.start', { text: `use ${TOKEN}`, turnId: '1' })
    await s.spawn('a1', `call it with ${TOKEN}`)
    for (const e of [
      { tool: 'Bash', command: `curl -H "x: ${TOKEN}" https://example.test` },
      { tool: 'Bash', command: 'ls', description: `list with ${TOKEN}` },
      // The cut at 60 falls inside the token, which leaves too little of it to recognise.
      { tool: 'Bash', command: `${'x'.repeat(48)} ${TOKEN}` },
    ])
      await (
        await s.begin(e)
      )()
    const text = `${await s.pane()}\n${await s.band()}`
    check(!has(text, /ghp_/), show(text))
    check(has(text, /curl -H "x: \[redacted\]/), show(text))
  })

  await trace('a failure in the pane never touches a tool call', (check) =>
    leavesCallsAlone('trace', check),
  )

  await trace('a subagent whose end never arrived stops the clock', async (check) => {
    const s = await session('trace')
    await s.spawn('a1', 'job')
    s.$.listed = [{ id: 'a1', status: 'running' }]
    await s.$.advance(3_600_000)
    check(s.$.timers() === 1, 'the clock stopped while the agent worked')
    s.$.listed = [{ id: 'a1', status: 'failed' }]
    await s.$.advance(2000)
    check(has(await s.pane(), /✗ Explore: job/), show(await s.pane()))
    check(s.$.timers() === 0, 'the clock still runs')
  })

  await trace('a subagent that is slow to start still ticks, then and after', async (check) => {
    const s = await session('trace')
    let start
    const spawned = s.fire('agent.spawn', { subagentType: 'Explore', description: 'job' }, () => {
      return new Promise((resolve) => (start = () => resolve({ agentId: 'a1', model: 'm' })))
    })
    await s.$.settle()
    await s.$.advance(5000)
    check(has(await s.pane(), /● Explore: job +5s/), show(await s.pane()))
    check(s.$.timers() === 1, 'the clock stopped before the agent started')
    s.$.listed = [{ id: 'a1', status: 'running' }]
    start()
    await spawned
    await s.$.advance(5000)
    check(s.$.timers() === 1, 'the clock stopped after the agent started')
  })

  await trace('a subagent that never starts is failed, and stops the clock', async (check) => {
    const s = await session('trace')
    const input = { subagentType: 'Explore', description: 'job' }
    const got = await s
      .fire('agent.spawn', input, async () => {
        throw new Error('no such type')
      })
      .catch((error) => error.message)
    check(got === 'no such type', `answered ${got}`)
    await s.$.advance(2000)
    check(has(await s.pane(), /✗ Explore: job/), show(await s.pane()))
    check(s.$.timers() === 0, 'the clock still runs')
  })

  await trace('no row shows a token', async (check) => {
    const s = await session('trace')
    await s.spawn('a1', `call it with ${TOKEN}`)
    for (const command of [`curl ${TOKEN}`, `${'x'.repeat(48)} ${TOKEN}`])
      await (
        await s.begin({ tool: 'Bash', command }, new Error(`refused ${TOKEN}`))
      )()
    const { text } = await s.fire('command.run', { command: 'trace-tree', args: '' })
    check(!has(`${text}${await s.pane()}`, /ghp_/), show(text))
  })

  await trace('a call is drawn while it runs, and its time ticks', async (check) => {
    const s = await session('trace')
    await s.pane()
    const before = s.$.seen.redraws
    const end = await s.begin({ tool: 'Bash', command: 'npm test' })
    check(s.$.seen.redraws > before, 'no redraw when the call started')
    check(has(await s.pane(), /● Bash: npm test/), show(await s.pane()))
    const started = s.$.seen.redraws
    await s.$.advance(3000)
    check(s.$.seen.redraws - started === 3, `${s.$.seen.redraws - started} redraws in 3 seconds`)
    check(has(await s.pane(), /Bash: npm test +3s/), show(await s.pane()))
    await end()
    check(has(await s.pane(), /✓ Bash: npm test +3\.0s/), show(await s.pane()))
  })

  await trace('a subagent is drawn as soon as it starts', async (check) => {
    const s = await session('trace')
    await s.pane()
    const before = s.$.seen.redraws
    await s.spawn('a1', 'find callers')
    check(s.$.seen.redraws > before, 'no redraw when the agent started')
    await s.$.advance(2000)
    check(has(await s.pane(), /Explore: find callers +2s/), show(await s.pane()))
  })

  await trace('one clock, and none when idle', async (check) => {
    const s = await session('trace')
    check(s.$.timers() === 0, 'a timer runs before any work')
    const ends = [
      await s.begin({ tool: 'Bash', command: 'a' }),
      await s.begin({ tool: 'Bash', command: 'b' }),
    ]
    check(s.$.timers() === 1, `${s.$.timers()} timers for two calls`)
    await s.reload()
    ends.push(await s.begin({ tool: 'Bash', command: 'c' }))
    check(s.$.timers() === 1, `${s.$.timers()} timers after a reload`)
    for (const end of ends) await end()
    await s.$.advance(2000)
    const { redraws } = s.$.seen
    await s.$.advance(600_000)
    check(s.$.timers() === 0 && s.$.seen.redraws === redraws, 'the clock still works when idle')
  })

  for (const [mod, name] of [
    ['mission-control', 'subagents'],
    ['trace', 'trace-tree'],
  ]) {
    await test(mod, `/${name} opens the pane while Claude is working`, async (check) => {
      const s = await session(mod)
      const spec = s.$.seen.commands.find((c) => c.name === name)
      check(spec?.immediate === true, 'typed during a turn, it waits for the turn to end')
    })
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exit(failures.length === 0 ? 0 : 1)
