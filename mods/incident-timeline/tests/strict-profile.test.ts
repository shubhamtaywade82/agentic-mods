// While an incident is open, incident-timeline itself holds destructive commands for a typed code.
// It must not depend on another mod to do it: the regulated preset installs this mod and not
// command-guard. A held command must never reach the host tool, so each test counts executions.

import { expect, test } from 'claude-code/testing'

type Stub = Parameters<Parameters<typeof test>[1]>[1]
type Driver = Parameters<Parameters<typeof test>[1]>[0]

type Host = { ran: string[]; questions: string[] }

/** `answer` turns the question into what the person typed. */
function stubEngine(on: Stub, answer: (question: string) => string = () => 'no'): Host {
  const host: Host = { ran: [], questions: [] }
  const missing = (): never => {
    throw new Error('ENOENT: no such file')
  }
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('fs.read', missing)
  on('fs.stat', missing)
  on('fs.write', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', (_$, e) => {
    if (e.tool === 'AskUserQuestion') {
      const question = e.questions[0]?.question ?? ''
      host.questions.push(question)
      return { result: { answers: { [question]: answer(question) } } }
    }
    host.ran.push(String((e as { command?: unknown }).command ?? e.tool))
    return { result: 'host ran' }
  })
  return host
}

const typedCode = (question: string): string => /type ([0-9A-F]{6})/.exec(question)?.[1] ?? ''

function incident($: Driver, args: string) {
  return $.command.run({
    command: 'incident',
    args,
    // Typed by the person: closing an incident is refused from anywhere else.
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
}

async function denied($: Driver, command: string): Promise<boolean> {
  const result = (await $.tool.call({ tool: 'Bash', command })) as {
    deny?: unknown
    isError?: unknown
  }
  return typeof result.deny === 'string' || result.isError === true
}

test('with no incident open, a destructive command is not held by this mod', async ($, on) => {
  const host = stubEngine(on)
  expect(await denied($, 'rm -rf build')).toBe(false)
  expect(host.questions.length).toBe(0)
  expect(host.ran).toEqual(['rm -rf build'])
})

test('during an incident, a destructive command with a wrong code does not run', async ($, on) => {
  const host = stubEngine(on)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'rm -rf build')).toBe(true)
  expect(host.questions.length).toBe(1)
  expect(host.ran).toEqual([])
})

test('during an incident, the typed code lets the command run once', async ($, on) => {
  const host = stubEngine(on, typedCode)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'rm -rf build')).toBe(false)
  expect(host.ran).toEqual(['rm -rf build'])
})

test('a command the Kit policy guards is held too', async ($, on) => {
  const host = stubEngine(on)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'terraform apply')).toBe(true)
  expect(host.questions.length).toBe(1)
  expect(host.ran).toEqual([])
})

test('during an incident, an always-block command is refused without a question', async ($, on) => {
  const host = stubEngine(on, typedCode)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'dd if=/dev/zero of=/dev/sda')).toBe(true)
  expect(host.questions.length).toBe(0)
  expect(host.ran).toEqual([])
})

test('during an incident, an ordinary command runs without a question', async ($, on) => {
  const host = stubEngine(on)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'git status')).toBe(false)
  expect(host.questions.length).toBe(0)
})

test('during an incident, a Kit human-only command is refused without a question', async ($, on) => {
  const host = stubEngine(on, typedCode)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'kit accept-changes')).toBe(true)
  expect(host.questions.length).toBe(0)
  expect(host.ran).toEqual([])
})

test('during an incident, a Kit human-only command behind a destructive one is refused without a question', async ($, on) => {
  const host = stubEngine(on, typedCode)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'rm -rf build && kit accept-changes')).toBe(true)
  expect(host.questions.length).toBe(0)
  expect(host.ran).toEqual([])
})

test('during an incident, a Kit command that is not human-only is not refused as human-only', async ($, on) => {
  const host = stubEngine(on)
  await incident($, 'open inc-1 outage')
  expect(await denied($, 'kit feature accept F-1 --by me')).toBe(false)
  expect(host.questions.length).toBe(0)
  expect(host.ran).toEqual(['kit feature accept F-1 --by me'])
})

test('closing the incident ends the hold', async ($, on) => {
  const host = stubEngine(on)
  await incident($, 'open inc-1 outage')
  await incident($, 'close')
  expect(await denied($, 'rm -rf build')).toBe(false)
  expect(host.questions.length).toBe(0)
})
