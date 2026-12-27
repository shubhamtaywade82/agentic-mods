/**
 * End to end: the rfe-explorer pane follows the Rails file Claude reads and edits.
 *
 * The mod runs against the stand-in engine of lib/pane-harness.mjs and a stand-in kit whose impact
 * answers the test releases one by one, so a slow answer, an edit while it is on its way, and a tool
 * call that would have to wait for it are all visible.
 *
 *   node packages/tooling/test-rfe-pane-hook.mjs
 */
import { setTimeout } from 'node:timers/promises'

import { CWD, dispose, session } from './lib/pane-harness.mjs'
import { run } from './lib/repo.mjs'

const HANG_MS = 5000
const STORY = 'app/models/story.rb'
const TAG = 'app/models/tag.rb'
const PROFILE = 'name: shop\ncodeIntelligence:\n  provider: rails-flow-explorer\n'
const RAILS = { [`${CWD}/config/routes.rb`]: '', [`${CWD}/.ai-kit/project.yml`]: PROFILE }
const SAVED = `${CWD}/.ai-kit/runs/FEAT-001/code-intelligence/impact-analysis.json`

const symbol = (label, file, kind = 'model') => ({ id: `${kind}:${label}`, kind, label, file })
const inferred = (node) => ({ ...node, confidence: 'inferred' })

/** An impact answer in the kit's own shape, with `callers` direct callers. */
function impact(
  file,
  { label = 'Story', callers = 1, revision = 'aaa1111', stale = false, risks = [] } = {},
) {
  const caller = (i) => ({
    ...symbol(`Caller${i}Controller`, `app/controllers/caller${i}_controller.rb`, 'controller'),
    confidence: 'explicit',
  })
  return {
    provenance: {
      repository: 'r',
      revision,
      dirty: false,
      generatedAt: '2026-12-26T20:00:00.000Z',
      stale,
    },
    changedFiles: [file],
    matchedSymbols: [symbol(label, file)],
    invocationCallers: {
      direct: Array.from({ length: callers }, (_, i) => caller(i + 1)),
      transitive: [inferred(symbol('GET /stories', 'config/routes.rb', 'route'))],
    },
    dataDependencies: [
      {
        ...inferred(symbol('stories', 'db/schema.rb', 'database_table')),
        relation: 'data_dependency',
      },
    ],
    relatedTests: [symbol('spec/models/story_spec.rb', 'spec/models/story_spec.rb', 'test')],
    unverifiedRisks: risks,
  }
}

/** The quick answer: callers and tests from source, with what it left out named and absent. */
function quickImpact(file, options = {}) {
  const { invocationCallers, relatedTests, ...rest } = impact(file, options)
  delete rest.dataDependencies
  return {
    ...rest,
    scope: 'source',
    invocationCallers: { direct: invocationCallers.direct },
    relatedTests: options.hasTests === false ? [] : relatedTests,
    notComputed: ['invocationCallers.transitive', 'dataDependencies', 'textualReferences'],
  }
}

/** What Rails Flow Explorer puts first among its notes when git refuses the folder for its owner. */
const REFUSED =
  "Git refuses to read this checkout, because another account owns the folder (git calls it dubious ownership). Its owner can change that, or the user can trust the folder in git's safe.directory setting. Rails Flow Explorer can't tell what changed here, so it builds every answer afresh, which is slower, and the revision doesn't identify the code."

/** How a released kit refuses an argument it does not know. */
const OLD_KIT =
  'invalid input: [\n  {\n    "code": "unrecognized_keys",\n    "keys": [\n      "sourceOnly"\n    ],\n    "path": [],\n    "message": "Unrecognized key: \\"sourceOnly\\""\n  }\n]'

/** A stand-in kit and git. Impact answers wait until the test releases them, unless `isInstant`. */
function fakeKit({
  version = '2.17.0',
  health,
  status = '',
  isInstant = false,
  hasQuick = false,
} = {}) {
  const waiting = []
  const waitingFull = []
  const json = (tool, result) => ({ stdout: JSON.stringify({ ok: true, tool, result }) })
  const kit = {
    head: 'aaa1111',
    status,
    version,
    asked: [],
    /** The questions in order, each quick or full, for a kit that has both. */
    kinds: [],
    health: health ?? { status: 'ok', result: { ok: true, details: 'v5' } },
    /** Ends the oldest question with an envelope the kit would print. */
    answer: async (s, result) => {
      waiting.shift()?.(json('changed_impact', result))
      await s.$.settle()
    },
    giveQuick: (s, file, options) =>
      kit.answer(s, { status: 'ok', result: quickImpact(file, options) }),
    /** Ends the oldest full question of a kit that has the quick mode too. */
    giveFull: async (s, result) => {
      waitingFull.shift()?.(json('changed_impact', result))
      await s.$.settle()
    },
    give: (s, file, options) => kit.answer(s, { status: 'ok', result: impact(file, options) }),
    open: () => waiting.length,
    run: (argv) => {
      const line = argv.join(' ')
      if (line === 'kit --version')
        return kit.version === null ? { exitCode: 127, stdout: '' } : { stdout: `${kit.version}\n` }
      if (line === 'git rev-parse HEAD')
        return kit.head === null ? { exitCode: 128, stdout: '' } : { stdout: `${kit.head}\n` }
      if (line.startsWith('git status')) return { stdout: kit.status }
      if (line.startsWith('kit code health')) return json('health', kit.health)
      if (line.startsWith('kit code changed_impact')) {
        const { files, query, sourceOnly } = JSON.parse(argv[4])
        if (sourceOnly === true && !hasQuick)
          return {
            exitCode: 1,
            // As a real kit prints a refusal: the answer on one line, then the text for a person.
            stdout: `${JSON.stringify({ ok: false, tool: 'changed_impact', error: OLD_KIT })}\n\n${OLD_KIT}\n`,
          }
        if (hasQuick) kit.kinds.push(`${sourceOnly === true ? 'quick' : 'full'} ${files.join(',')}`)
        kit.asked.push(`${query} ${files.join(',')}`)
        if (isInstant) return json('changed_impact', { status: 'ok', result: impact(files[0]) })
        const line = hasQuick && sourceOnly !== true ? waitingFull : waiting
        return new Promise((resolve) => line.push(resolve))
      }
      return { exitCode: 1, stdout: '' }
    },
  }
  return kit
}

const failures = []
async function test(label, body) {
  const problems = []
  const check = (ok, detail) => ok || problems.push(detail)
  try {
    const hung = Symbol('hung')
    const limit = setTimeout(HANG_MS, hung, { ref: true })
    if ((await Promise.race([body(check), limit])) === hung)
      problems.push('something waited for an answer that never came')
  } catch (error) {
    problems.push(`threw ${error instanceof Error ? error.stack : String(error)}`)
  }
  if (problems.length > 0) failures.push(label)
  run(`rfe-explorer: ${label}${problems.map((p) => `\n       ${p}`).join('')}`, {
    ok: problems.length === 0,
  })
}
const has = (text, pattern) => pattern.test(text)
const show = (text) => `drew:\n${text.replace(/^/gm, '         ')}`

/** A Rails session with the mod loaded, and shorthands for what a test does in it. */
async function rails(options = {}, kit = fakeKit()) {
  const times = options.times ?? {}
  const s = await session('rfe-explorer', { files: RAILS, ...options, times, kit: kit.run })
  const tool = async (name, file, result) => {
    const end = await s.begin(
      { tool: name, file_path: file.startsWith('/') ? file : `${CWD}/${file}` },
      result,
    )
    return end()
  }
  return Object.assign(s, {
    kit,
    read: (file, result) => tool('Read', file, result),
    edit: async (file, result) => {
      times[`${CWD}/${file}`] = await s.$.clock.now()
      kit.status = ` M ${file}\0`
      return tool('Edit', file, result)
    },
    command: (args = '') => s.fire('command.run', { command: 'rfe', args }),
  })
}

try {
  await test('a file Claude reads is asked about and its impact is drawn', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    check(s.kit.asked.join() === `Story ${STORY}`, `asked: ${s.kit.asked.join(' | ')}`)
    const waiting = await s.pane()
    check(has(waiting, /story\.rb/) && has(waiting, /checking/i), show(waiting))
    await s.kit.give(s, STORY)
    const text = await s.pane()
    check(has(text, /Caller1Controller.*\[explicit\]/), show(text))
    check(has(text, /GET \/stories.*\[inferred\]/), show(text))
    check(has(text, /stories {2}data_dependency {2}\[inferred\]/), show(text))
    check(has(text, /spec\/models\/story_spec\.rb/), show(text))
    check(has(text, /current/) && !has(text, /older/), show(text))
  })

  await test('the wait counts up each second, with no event', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.pane()
    const before = s.$.seen.redraws
    await s.$.advance(5000)
    check(s.$.seen.redraws - before >= 5, `${s.$.seen.redraws - before} redraws in 5 seconds`)
    check(has(await s.pane(), /checking \d+s/i), show(await s.pane()))
  })

  await test('an edit marks the answer older at once, then the new one replaces it', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY)
    await s.pane()
    const before = s.$.seen.redraws
    await s.edit(STORY)
    check(s.$.seen.redraws > before, 'the edit did not redraw the pane')
    const text = await s.pane()
    check(has(text, /older/) && has(text, /Caller1Controller/), show(text))
    await s.$.advance(10_000)
    check(s.kit.asked.length === 2, `asked ${s.kit.asked.length} times`)
    check(
      has(await s.pane(), /older/),
      'the old answer lost its mark while the new one is on its way',
    )
    await s.kit.give(s, STORY, { callers: 2, revision: 'aaa1111+dirty.1' })
    const after = await s.pane()
    check(has(after, /Caller2Controller/) && !has(after, /older/), show(after))
  })

  await test('many edits make one question, after they settle', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY)
    for (let i = 0; i < 8; i++) {
      await s.edit(STORY)
      await s.$.advance(1000)
    }
    check(s.kit.asked.length === 1, `asked ${s.kit.asked.length} times during the edits`)
    await s.$.advance(20_000)
    check(s.kit.asked.length === 2, `asked ${s.kit.asked.length} times in all`)
  })

  await test('an edit while the answer is on its way leaves it older, and it is asked again', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.edit(STORY)
    await s.kit.give(s, STORY)
    check(has(await s.pane(), /older/), show(await s.pane()))
    await s.$.advance(20_000)
    check(s.kit.asked.length === 2, `asked ${s.kit.asked.length} times`)
  })

  await test('one question at a time, and an answer goes to the file it was asked for', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.read(TAG)
    await s.$.advance(20_000)
    check(s.kit.asked.length === 1 && s.kit.open() === 1, `asked: ${s.kit.asked.join(' | ')}`)
    await s.kit.give(s, STORY, { callers: 3 })
    let text = await s.pane()
    check(has(text, /tag\.rb/) && has(text, /story\.rb.*3 callers/), show(text))
    await s.$.advance(20_000)
    check(s.kit.asked[1] === `Tag ${TAG}`, `asked: ${s.kit.asked.join(' | ')}`)
    await s.kit.give(s, TAG, { label: 'Tag' })
    text = await s.pane()
    check(has(text, /Tag /) && !has(text, /Caller3Controller/), show(text))
  })

  await test('a tool call never waits for the kit', async (check) => {
    const never = () => new Promise(() => undefined)
    const s = await session('rfe-explorer', { files: RAILS, kit: never })
    const end = await s.begin({ tool: 'Edit', file_path: `${CWD}/${STORY}` })
    const answer = await Promise.race([
      end(),
      s.$.settle()
        .then(() => s.$.settle())
        .then(() => 'late'),
    ])
    check(answer?.result === 'ok', `the call answered ${JSON.stringify(answer)}`)
    const mcp = await s.begin({ tool: 'mcp__kit__kit_code_search' })
    const other = await Promise.race([
      mcp(),
      s.$.settle()
        .then(() => s.$.settle())
        .then(() => 'late'),
    ])
    check(other?.result === 'ok', 'an RFE tool call waited for the pane')
    const turn = await Promise.race([
      s.fire('turn.start', { text: 'x', turnId: '1' }),
      s.$.settle().then(() => 'late'),
    ])
    check(turn !== 'late', 'the turn waited for the pane')
  })

  await test('a failure in the pane never touches a tool call or a turn', async (check) => {
    for (const outcome of [{ result: 'ok' }, { deny: 'no' }, new Error('boom')]) {
      const s = await rails()
      s.$.breakOps(true)
      const call = { tool_use_id: 't', tool: 'Edit', file_path: `${CWD}/${STORY}` }
      let runs = 0
      const answer = async () => {
        runs++
        if (outcome instanceof Error) throw outcome
        return outcome
      }
      const got = await s.fire('tool.call', call, answer).catch((error) => error)
      check(got === outcome && runs === 1, `ran ${runs} times, answered ${String(got)}`)
      for (const event of ['turn.start', 'turn.complete']) {
        const turn = { turnId: '1' }
        const passed = await s.fire(event, { reason: 'answer', turnId: '1' }, async () => turn)
        check(passed === turn, `${event} was touched`)
      }
      await s.$.settle()
      check(
        s.$.seen.logs.every((line) => line.to === 'debug'),
        'a failure was shown to the person',
      )
    }
  })

  await test('it rests when nothing is due', async (check) => {
    const s = await rails()
    check(s.$.timers() === 0, 'a timer runs before any work')
    await s.read(STORY)
    await s.$.advance(3000)
    check(s.$.timers() === 1, `${s.$.timers()} timers`)
    await s.kit.give(s, STORY)
    await s.pane()
    await s.$.advance(3000)
    const { redraws } = s.$.seen
    const runs = s.$.seen.runs.length
    await s.$.advance(600_000)
    check(s.$.timers() === 0, `${s.$.timers()} timers when idle`)
    check(s.$.seen.redraws === redraws && s.$.seen.runs.length === runs, 'work was done while idle')
  })

  await test('a closed pane asks nothing, and opening it catches up', async (check) => {
    const s = await rails()
    await s.read(STORY)
    s.$.closePane()
    await s.edit(STORY)
    await s.$.advance(60_000)
    check(s.kit.asked.length === 0, `asked: ${s.kit.asked.join(' | ')}`)
    check(s.$.timers() === 0, 'a timer runs for a closed pane')
    await s.command()
    await s.$.advance(3000)
    check(s.kit.asked.length === 1, 'opening it asked nothing')
  })

  await test('opens by itself once, without focus, and never after the person closed it', async (check) => {
    const s = await rails()
    await s.fire('turn.start', { text: 'hello', turnId: '1' })
    await s.$.settle()
    check(s.$.seen.opens.length === 0, 'opened before any Rails file was touched')
    await s.read(STORY)
    check(s.$.seen.opens.length === 1, `opened ${s.$.seen.opens.length} times`)
    check(!('focus' in (s.$.seen.opens[0] ?? {})), 'took focus')
    s.$.closePane()
    await s.edit(TAG)
    await s.reload()
    await s.edit(STORY)
    await s.fire('turn.start', { text: 'more', turnId: '2' })
    await s.$.settle()
    check(s.$.seen.opens.length === 1, 'opened again after the person closed it')
  })

  await test('/rfe off stops the scans, manual only stops it opening', async (check) => {
    const off = await rails()
    await off.command('off')
    await off.read(STORY)
    await off.$.advance(60_000)
    check(off.$.seen.opens.length === 0 && off.kit.asked.length === 0, 'off still works')
    const manual = await rails()
    await manual.command('manual')
    await manual.read(STORY)
    await manual.$.advance(5000)
    check(manual.$.seen.opens.length === 0, 'manual opened it')
    await manual.command()
    await manual.$.advance(3000)
    check(manual.kit.asked.length === 1, 'manual does not follow once open')
  })

  await test('a folder that is not a Rails app stays quiet, and /rfe says why', async (check) => {
    const s = await rails({ files: {} })
    await s.read(STORY)
    await s.$.advance(60_000)
    check(s.$.seen.opens.length === 0 && s.$.seen.runs.length === 0, `ran ${s.$.seen.runs.length}`)
    const { text } = await s.command()
    check(has(text, /config\/routes\.rb/), text)
  })

  await test('files outside the app, and calls that failed, are not followed', async (check) => {
    const s = await rails()
    await s.read('/elsewhere/app/models/x.rb')
    await s.read('README.md')
    await s.read(STORY, { deny: 'no' })
    await s.edit(STORY, { isError: true, result: 'x' })
    await s.$.advance(60_000)
    check(s.kit.asked.length === 0, `asked: ${s.kit.asked.join(' | ')}`)
  })

  const steps = [
    ['no kit', { kit: { version: null } }, /npm install -g @agentic-sdlc-kit\/cli/],
    [
      'an old kit',
      { kit: { version: '1.20.0' } },
      /1\.20\.0.*\n.*npm install -g @agentic-sdlc-kit\/cli/,
    ],
    ['no .ai-kit yet', { files: { [`${CWD}/config/routes.rb`]: '' } }, /→ kit init \./],
    [
      'a profile without the provider',
      { files: { ...RAILS, [`${CWD}/.ai-kit/project.yml`]: 'name: shop\n' } },
      /→ kit codeintel setup/,
    ],
    [
      'the server not registered',
      {
        kit: {
          health: { status: 'ok', result: { ok: false, details: 'x failed: unknown_server' } },
        },
      },
      /→ kit mcp install rails-flow-explorer/,
    ],
    [
      'no rails-ai-context',
      {
        kit: {
          health: { status: 'ok', result: { ok: false, details: 'spawn rails-ai-context ENOENT' } },
        },
      },
      /→ gem install rails-ai-context/,
    ],
  ]
  for (const [label, { kit, files = RAILS }, expected] of steps)
    await test(`setup, ${label}: the pane opens and names one step`, async (check) => {
      const s = await rails({ files }, fakeKit(kit))
      await s.read(STORY)
      await s.$.advance(5000)
      const text = await s.pane()
      check(s.$.seen.opens.length === 1, 'the pane did not open')
      check(has(text, expected), show(text))
      check((text.match(/→/g) ?? []).length === 1, `more than one step; ${show(text)}`)
      check(s.kit.asked.length === 0, 'asked before setup was done')
      const answer = await s.command()
      await s.$.settle()
      check(!has(answer.text, /undefined|null/), answer.text)
    })

  await test('once the step is done the pane goes on by itself', async (check) => {
    const files = { [`${CWD}/config/routes.rb`]: '' }
    const s = await rails({ files })
    await s.read(STORY)
    await s.$.advance(5000)
    files[`${CWD}/.ai-kit/project.yml`] = PROFILE
    await (
      await s.begin({ tool: 'Bash', command: 'kit init .' })
    )()
    await s.$.advance(5000)
    check(s.kit.asked.length === 1, show(await s.pane()))
  })

  await test('a refusal or a broken answer is shown as a reason, never as no callers', async (check) => {
    for (const [result, pattern] of [
      [{ status: 'refused', reason: 'tool refused the call' }, /refused/],
      [{ status: 'ok', result: { nope: 1 } }, /shape|sections/],
    ]) {
      const s = await rails()
      await s.read(STORY)
      await s.$.advance(3000)
      await s.kit.answer(s, result)
      const text = await s.pane()
      check(has(text, pattern) && !has(text, /Direct callers/), show(text))
      await s.$.advance(60_000)
      check(s.kit.asked.length === 1, 'asked again with nothing changed')
    }
  })

  await test('a file the provider knows nothing about says so', async (check) => {
    const s = await rails()
    await s.read('lib/sponge.rb')
    await s.$.advance(3000)
    const nothing = {
      ...impact('lib/sponge.rb'),
      matchedSymbols: [],
      relatedTests: [],
      dataDependencies: [],
    }
    nothing.invocationCallers = { direct: [], transitive: [] }
    await s.kit.answer(s, { status: 'ok', result: nothing })
    const text = await s.pane()
    check(has(text, /found nothing/i) && !has(text, /0 callers/), show(text))
  })

  await test('an answer the provider calls stale says stale', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY, { stale: true })
    const text = await s.pane()
    check(has(text, /stale/) && !has(text, /✓ current/), show(text))
  })

  await test('a second edit of a file not in git that the provider missed is not called current', async (check) => {
    const NEW = 'app/models/fresh.rb'
    const s = await rails()
    const write = async () => {
      await s.edit(NEW)
      s.kit.status = `?? ${NEW}\0`
    }
    await write()
    await s.$.advance(5000)
    await s.kit.give(s, NEW, { revision: 'aaa1111+dirty.same' })
    check(has(await s.pane(), /current/), show(await s.pane()))
    await write()
    await s.$.advance(20_000)
    await s.kit.give(s, NEW, { revision: 'aaa1111+dirty.same' })
    const text = await s.pane()
    check(!has(text, /✓ current/) && has(text, /older/), show(text))
    await s.$.advance(120_000)
    check(s.kit.asked.length === 2, `asked ${s.kit.asked.length} times for the same tree`)
  })

  await test('without git the age is unknown, and nothing is asked twice', async (check) => {
    const s = await rails()
    s.kit.head = null
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY, { revision: 'working-tree' })
    const text = await s.pane()
    check(has(text, /unknown/) && !has(text, /✓ current/), show(text))
    await s.$.advance(120_000)
    check(s.kit.asked.length === 1, `asked ${s.kit.asked.length} times`)
  })

  await test('when git refuses the folder the pane gives the reason, not that there is no git', async (check) => {
    const s = await rails()
    s.kit.head = null
    await s.read(STORY)
    await s.$.advance(3000)
    const refused = { revision: 'working-tree+dirty.0a1b2c3d', risks: ['a caveat', REFUSED] }
    await s.kit.give(s, STORY, refused)
    const text = await s.pane()
    check(
      has(text, /unknown: Git refuses .*dubious ownership.*safe\.directory setting\.$/m),
      show(text),
    )
    check(!has(text, /no git here/) && !has(text, /✓ current/), show(text))
    check(!has(text, /builds every answer afresh/), show(text))
    check(has(text, /Caller1Controller/), show(text))
    await s.edit(STORY)
    check(has(await s.pane(), /older: from before/), show(await s.pane()))
  })

  await test('an answer about a checkout that was only partly read is not called current', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    const stopped = REFUSED.replace(/^.*?setting\./, 'Git was stopped before it finished.')
    await s.kit.give(s, STORY, { revision: 'aaa1111+dirty.0a1b2c3d', risks: [stopped] })
    const text = await s.pane()
    check(has(text, /unknown: Git was stopped before it finished\.$/m), show(text))
    check(!has(text, /✓ current/), show(text))
    await s.read(TAG)
    check(has(await s.pane(), /story\.rb.*\n?.*unknown/), show(await s.pane()))
  })

  await test('a reason that wraps takes its rows from the lists, not from below the pane', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    const refused = { revision: 'working-tree+dirty.0a1b2c3d', risks: [REFUSED], callers: 40 }
    await s.kit.give(s, STORY, refused)
    const rowsAt = async (columns) => {
      const lines = (await s.pane(38, columns)).split('\n')
      const reason = lines.find((line) => /unknown: Git.*setting\.$/.test(line))
      check(reason !== undefined, `the reason is cut at ${columns} columns`)
      // The least a line of this length can take. Every other line is cut to one row.
      return lines.length - 1 + Math.ceil((reason?.length ?? 0) / columns)
    }
    const wide = await rowsAt(300)
    for (const columns of [120, 80, 45, 30]) {
      const rows = await rowsAt(columns)
      check(rows <= wide, `${rows} rows at ${columns} columns, ${wide} when it takes one`)
    }
  })

  await test('a folder without git keeps its own wording, whatever else the answer warns of', async (check) => {
    const s = await rails()
    s.kit.head = null
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY, { revision: 'working-tree', risks: ['Git history was not read.'] })
    const text = await s.pane()
    check(has(text, /unknown: no git here, so its age is not known/), show(text))
  })

  await test('an edit to a README does not age an answer', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY)
    await s.edit('README.md')
    await s.$.advance(5000)
    check(!has(await s.pane(), /older/) && s.kit.asked.length === 1, show(await s.pane()))
  })

  await test('the end of the turn asks at once', async (check) => {
    const s = await rails()
    await s.edit(STORY)
    await s.fire('turn.complete', { reason: 'answer', turnId: '1' })
    await s.$.advance(1000)
    check(s.kit.asked.length === 1, `asked ${s.kit.asked.length} times`)
  })

  await test('a change made by a command or by the person is noticed', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY)
    await (
      await s.begin({ tool: 'Bash', command: 'ls' })
    )()
    await s.$.advance(3000)
    check(!has(await s.pane(), /older/), 'a command that changed nothing aged the answer')
    s.kit.head = 'bbb2222'
    await (
      await s.begin({ tool: 'Bash', command: 'git pull' })
    )()
    await s.$.advance(2000)
    check(has(await s.pane(), /older/), show(await s.pane()))
  })

  await test('a reload keeps the picture and does not wait for a lost answer', async (check) => {
    const s = await rails()
    await s.read(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY)
    await s.edit(STORY)
    await s.$.advance(20_000)
    await s.reload()
    check(has(await s.pane(), /Caller1Controller/), show(await s.pane()))
    await s.$.advance(20_000)
    check(s.kit.asked.length === 3, `asked ${s.kit.asked.length} times`)
    check(s.$.timers() === 1, `${s.$.timers()} timers`)
  })

  await test('the saved verify snapshot is a second view, and the cockpit state keeps its shape', async (check) => {
    const saved = JSON.stringify(impact(STORY, { callers: 4 }))
    const s = await rails({ files: { ...RAILS, [SAVED]: saved }, runs: ['FEAT-001'] })
    const answer = await s.command('saved')
    check(has(answer.text, /FEAT-001/), answer.text)
    check(has(await s.pane(), /Caller4Controller/), show(await s.pane()))
    await s.read(STORY)
    await s.command()
    const live = await s.pane()
    check(has(live, /story\.rb/) && !has(live, /Caller4Controller/), show(live))
    const view = await s.$.state.get({ ref: { plugin: 'rfe-explorer', key: 'view' } })
    const keys = Object.keys(view).sort().join()
    check(keys === 'freshness,impact,loadedAt,reason,runId,status', keys)
    check(view.status === 'ready', view.status)
  })

  const both = () => rails({}, fakeKit({ hasQuick: true }))

  await test('after an edit the quick answer comes, and the full one once the turn ends', async (check) => {
    const s = await both()
    await s.edit(STORY)
    await s.$.advance(2000)
    check(s.kit.kinds.join() === `quick ${STORY}`, `asked: ${s.kit.kinds.join(' | ')}`)
    await s.kit.giveQuick(s, STORY, { callers: 2 })
    const quick = await s.pane()
    check(has(quick, /Caller2Controller.*\[explicit\]/) && has(quick, /current/), show(quick))
    check(has(quick, /Indirect callers and data links: checked when the turn ends/), show(quick))
    check(!has(quick, /0 indirect|0 data|Indirect callers \(/), show(quick))
    await s.$.advance(60_000)
    check(s.kit.kinds.length === 1, `asked while nothing changed: ${s.kit.kinds.join(' | ')}`)
    await s.fire('turn.complete', { reason: 'answer', turnId: 't1' })
    await s.$.settle()
    await s.$.advance(2000)
    check(
      s.kit.kinds.join() === `quick ${STORY},full ${STORY}`,
      `asked: ${s.kit.kinds.join(' | ')}`,
    )
    const asking = await s.pane()
    check(has(asking, /current/) && has(asking, /data links: checking \d+s/), show(asking))
    await s.kit.giveFull(s, { status: 'ok', result: impact(STORY, { callers: 2 }) })
    const text = await s.pane()
    check(has(text, /GET \/stories.*\[inferred\]/) && has(text, /data_dependency/), show(text))
    check(!has(text, /checked when|checking/), show(text))
    await s.$.advance(60_000)
    check(s.kit.kinds.length === 2, `asked again: ${s.kit.kinds.join(' | ')}`)
  })

  await test('an edit while the full question runs still gets its quick answer', async (check) => {
    const s = await both()
    await s.edit(STORY)
    await s.$.advance(2000)
    await s.kit.giveQuick(s, STORY)
    await s.fire('turn.complete', { reason: 'answer', turnId: 't1' })
    await s.$.advance(2000)
    await s.edit(STORY)
    check(has(await s.pane(), /older/), show(await s.pane()))
    await s.$.advance(3000)
    const second = `quick ${STORY},full ${STORY},quick ${STORY}`
    check(s.kit.kinds.join() === second, `asked: ${s.kit.kinds.join(' | ')}`)
    await s.kit.giveQuick(s, STORY, { callers: 3, revision: 'aaa1111+dirty.2' })
    await s.kit.giveFull(s, { status: 'ok', result: impact(STORY, { callers: 1 }) })
    const text = await s.pane()
    check(has(text, /Caller3Controller/) && has(text, /current/), show(text))
    check(has(text, /checked when the turn ends/), show(text))
  })

  await test('a full question that fails keeps the quick answer and says why', async (check) => {
    const s = await both()
    await s.edit(STORY)
    await s.$.advance(2000)
    await s.kit.giveQuick(s, STORY)
    await s.fire('turn.complete', { reason: 'answer', turnId: 't1' })
    await s.$.advance(2000)
    await s.kit.giveFull(s, { status: 'unavailable', reason: 'rails-ai-context timed out' })
    const text = await s.pane()
    check(has(text, /Caller1Controller/) && has(text, /current/), show(text))
    check(has(text, /→ /) && has(text, /not known for this file/), show(text))
    await s.$.advance(60_000)
    check(s.kit.kinds.length === 2, `asked again: ${s.kit.kinds.join(' | ')}`)
  })

  await test('callers found in source stay when the full answer has no class for the file', async (check) => {
    const s = await both()
    await s.edit(STORY)
    await s.$.advance(2000)
    await s.kit.giveQuick(s, STORY, { callers: 3 })
    await s.fire('turn.complete', { reason: 'answer', turnId: 't1' })
    await s.$.advance(2000)
    const nothing = impact(STORY, { callers: 0 })
    nothing.matchedSymbols = []
    nothing.relatedTests = []
    nothing.dataDependencies = []
    nothing.invocationCallers.transitive = []
    await s.kit.giveFull(s, { status: 'ok', result: nothing })
    const text = await s.pane()
    check(has(text, /Caller3Controller/) && has(text, /not known for this file/), show(text))
  })

  await test('a kit without the quick mode works as before, and the pane names the versions that are faster', async (check) => {
    const s = await rails()
    await s.edit(STORY)
    await s.$.advance(3000)
    await s.kit.give(s, STORY)
    const text = await s.pane()
    check(
      has(text, /GET \/stories/) && has(text, /Kit 2\.18\.0\+ and rfe-mcp 0\.8\.0\+/),
      show(text),
    )
    check(s.kit.asked.length === 1, `asked ${s.kit.asked.length} full questions`)
  })

  await test('the pane keeps to its height with the lines a quick answer adds', async (check) => {
    const s = await both()
    await s.edit(STORY)
    await s.$.advance(2000)
    await s.kit.giveQuick(s, STORY, { callers: 40 })
    const lines = (await s.pane(24, 80)).split('\n').length
    check(lines <= 24, `${lines} rows in a pane of 24`)
  })

  await test('/rfe opens the pane while Claude is working', async (check) => {
    const s = await rails()
    const spec = s.$.seen.commands.find((c) => c.name === 'rfe')
    check(spec?.immediate === true, 'typed during a turn, it waits for the turn to end')
  })
} finally {
  dispose()
}
process.exit(failures.length === 0 ? 0 : 1)
