// The kit context bridge: strict parsing of `kit context --json`, safe argv, changed-file
// parsing, and the fail-closed policy verdict. Offline; no process or file access.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  CHANGED_FILES_ARGVS,
  isSafeRepoPath,
  kitContextArgv,
  parseChangedFiles,
  parseKitContext,
  policyVerdict,
  type KitContext,
} from '../src/kit-context'

const PAYLOAD = {
  schemaVersion: 1,
  project: { name: 'client-api', stacks: ['ruby-rails'] },
  constitution: { present: true, required: true, ruleCount: 1, gate: 'passed' },
  files: ['app/services/a.rb'],
  rules: [
    {
      id: 'RAILS-SERVICE-001',
      title: 'Services return results',
      statement: 'Services return a result object.',
      status: 'active',
      mode: 'blocking',
      matchedFiles: ['app/services/a.rb'],
    },
  ],
  patterns: [{ id: 'service-object', name: 'Service object', problem: 'Logic leaks into controllers.' }],
  decisions: [{ id: 'ADR-0007', title: 'Use PostgreSQL', path: 'docs/adr/ADR-0007.md' }],
  verification: null,
  notes: [],
}

const parse = (raw: unknown) => parseKitContext(JSON.stringify(raw))

test('parses a schema v1 context payload', () => {
  const res = parse(PAYLOAD)
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.value.constitution.gate, 'passed')
    assert.equal(res.value.rules[0]?.id, 'RAILS-SERVICE-001')
  }
})

test('rejects non-JSON output instead of guessing', () => {
  assert.equal(parseKitContext('Usage: kit context').ok, false)
})

test('rejects an unknown schema version', () => {
  assert.equal(parse({ ...PAYLOAD, schemaVersion: 2 }).ok, false)
})

test('rejects a mistyped field rather than returning a partial context', () => {
  assert.equal(parse({ ...PAYLOAD, files: 'a.rb' }).ok, false)
  assert.equal(parse({ ...PAYLOAD, constitution: { ...PAYLOAD.constitution, gate: 'maybe' } }).ok, false)
})

test('rejects a malformed pattern or decision entry', () => {
  assert.equal(parse({ ...PAYLOAD, patterns: [{ id: 'x' }] }).ok, false)
  assert.equal(parse({ ...PAYLOAD, decisions: [{ id: 'ADR-1', title: 3, path: 'p' }] }).ok, false)
})

test('accepts a null gate (not evaluated) and a null verification', () => {
  const res = parse({ ...PAYLOAD, constitution: { ...PAYLOAD.constitution, gate: null } })
  assert.equal(res.ok, true)
  if (res.ok) assert.equal(res.value.constitution.gate, null)
})

test('argv carries the files as one comma-joined value and never shell text', () => {
  assert.deepEqual(kitContextArgv(['a.ts', 'b/c.ts']), ['kit', 'context', '--json', '--files', 'a.ts,b/c.ts'])
  assert.deepEqual(kitContextArgv([]), ['kit', 'context', '--json'])
})

test('argv drops unsafe paths instead of passing them on', () => {
  assert.deepEqual(kitContextArgv(['../etc/passwd', '-rf', 'ok.ts']), [
    'kit',
    'context',
    '--json',
    '--files',
    'ok.ts',
  ])
})

test('safe repository paths: no traversal, no absolute paths, no flags, no separators', () => {
  for (const ok of ['app/models/user.rb', 'src/a b.ts', 'docs/x@1.md']) assert.equal(isSafeRepoPath(ok), true, ok)
  for (const bad of ['../x', '/etc/passwd', 'C:/x', 'a\\b', '-rf', 'a,b', 'a\nb', 'a/../../b', '']) {
    assert.equal(isSafeRepoPath(bad), false, bad)
  }
})

test('changed files: safe, deduplicated, sorted, capped', () => {
  const text = 'b.ts\na.ts\n\n../escape.ts\na.ts\n/abs.ts\n'
  assert.deepEqual(parseChangedFiles(text), ['a.ts', 'b.ts'])
  const many = Array.from({ length: 1000 }, (_, i) => `f${i}.ts`).join('\n')
  assert.equal(parseChangedFiles(many).length, 500)
})

test('the git argvs are read-only', () => {
  for (const argv of CHANGED_FILES_ARGVS) {
    assert.equal(argv[0], 'git')
    assert.ok(['diff', 'ls-files'].includes(argv[1] as string))
  }
})

const context = (gate: KitContext['constitution']['gate'], required = true, present = true): KitContext => {
  const parsed = parse({
    ...PAYLOAD,
    constitution: { present, required, ruleCount: 1, gate },
  })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.value
}

test('verdict: a required constitution that passes is a pass', () => {
  assert.equal(policyVerdict(context('passed'), null).verdict, 'pass')
})

test('verdict: a failing gate is failing, never a pass', () => {
  assert.equal(policyVerdict(context('failed'), null).verdict, 'failing')
})

test('verdict: a blocked or unevaluated required gate is unavailable, never a pass', () => {
  assert.equal(policyVerdict(context('blocked'), null).verdict, 'unavailable')
  assert.equal(policyVerdict(context(null), null).verdict, 'unavailable')
})

test('verdict: no fetched context is unavailable, with the fetch error as the reason', () => {
  const v = policyVerdict(null, 'kit is not installed')
  assert.equal(v.verdict, 'unavailable')
  assert.equal(v.reason, 'kit is not installed')
})

test('verdict: a required project with no constitution is unavailable', () => {
  assert.equal(policyVerdict(context(null, true, false), null).verdict, 'unavailable')
})

test('verdict: an advisory constitution never blocks', () => {
  assert.equal(policyVerdict(context('failed', false), null).verdict, 'not-required')
})
