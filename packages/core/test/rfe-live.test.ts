// The live RFE search the pane shows, read from `kit code search`. Offline and pure. The success fixture is
// the kit's real stdout for `kit code search --args '{"query":"ApplicationController"}'` against an external
// Rails project, so the parser is tested against the contract the kit actually prints.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  checkKitVersion,
  KIT_ORCHESTRATE_MIN_VERSION,
  kitCodeSearchArgv,
  kitVersionArgv,
  parseKitCodeSearch,
} from '../src/rfe-live'

const REAL_SEARCH_STDOUT =
  '{"ok":true,"tool":"search","result":{"status":"ok","result":{"provenance":{"repository":"5176031539f6",' +
  '"revision":"89ab229+dirty.aecb867f","dirty":true,"dirtyHash":"aecb867f","generatedAt":"2026-12-07T03:12:46.361Z",' +
  '"stale":false,"sources":["rails-flow-explorer"]},"notes":["Static analysis only: rails-ai-context could not boot ' +
  "the application. App boot failed (Bundler::GemNotFound: Could not find gem 'rails (~> 8.0)' in locally installed " +
  'gems.). Serving static analysis; runtime-only data is marked [UNAVAILABLE]. Run rails-ai-context doctor for ' +
  'details."],"matches":[{"id":"controller:ApplicationController","kind":"controller","label":"ApplicationController",' +
  '"file":"app/controllers/application_controller.rb","matchedBy":"label"}]}}}\n'

const envelope = (result: unknown) => JSON.stringify({ ok: true, tool: 'search', result })

test('the search argv carries the query as one JSON value, with no shell quoting', () => {
  assert.deepEqual(kitCodeSearchArgv('Charge "x"', '.'), [
    'kit',
    'code',
    'search',
    '--args',
    '{"query":"Charge \\"x\\""}',
    '--project',
    '.',
  ])
})

test('the kit\'s real search output parses to its provenance, notes and matches', () => {
  const outcome = parseKitCodeSearch('ApplicationController', 0, REAL_SEARCH_STDOUT)
  assert.equal(outcome.status, 'ok')
  if (outcome.status !== 'ok') return
  assert.deepEqual(outcome.search, {
    query: 'ApplicationController',
    revision: '89ab229+dirty.aecb867f',
    dirty: true,
    stale: false,
    notes: [
      "Static analysis only: rails-ai-context could not boot the application. App boot failed (Bundler::GemNotFound: Could not find gem 'rails (~> 8.0)' in locally installed gems.). Serving static analysis; runtime-only data is marked [UNAVAILABLE]. Run rails-ai-context doctor for details.",
    ],
    matches: [
      {
        id: 'controller:ApplicationController',
        kind: 'controller',
        label: 'ApplicationController',
        file: 'app/controllers/application_controller.rb',
        matchedBy: 'label',
      },
    ],
  })
})

test('an ok search with no matches is a result, not a failure', () => {
  const stdout = envelope({
    status: 'ok',
    result: { provenance: { revision: 'abc', dirty: false, stale: false }, notes: [], matches: [] },
  })
  const outcome = parseKitCodeSearch('nothing', 0, stdout)
  assert.deepEqual(outcome, {
    status: 'ok',
    search: { query: 'nothing', revision: 'abc', dirty: false, stale: false, notes: [], matches: [] },
  })
})

const kitStates: Array<[string, string]> = [
  ['disabled', 'the project profile has no codeIntelligence section'],
  ['unavailable', 'the provider did not answer'],
  ['refused', 'the provider refused the query'],
]
for (const [status, reason] of kitStates) {
  test(`the kit's ${status} state is shown with its reason`, () => {
    const outcome = parseKitCodeSearch('x', 0, envelope({ status, reason }))
    assert.deepEqual(outcome, { status, message: reason })
  })
}

test('a kit state with no reason is shown by its name, never blank', () => {
  assert.deepEqual(parseKitCodeSearch('x', 0, envelope({ status: 'disabled' })), {
    status: 'disabled',
    message: 'disabled',
  })
})

test('a tool error from the kit is a failure carrying the kit\'s message', () => {
  const outcome = parseKitCodeSearch('x', 1, '{"ok":false,"tool":"search","error":"query is too long"}')
  assert.deepEqual(outcome, { status: 'failed', message: 'query is too long' })
})

test('a usage error (exit 2) with no JSON is a failure naming the exit code', () => {
  assert.deepEqual(parseKitCodeSearch('x', 2, ''), { status: 'failed', message: 'kit code exited 2' })
})

// The exact stderr and exit code the published kit 1.13.0 prints for `kit code`, which predates the command.
const OLD_KIT_STDERR = "kit: unknown command 'code'\nRun 'kit --help' for usage.\n"

test('a kit that predates `kit code` is unsupported, with the update command', () => {
  const outcome = parseKitCodeSearch('x', 1, '', OLD_KIT_STDERR)
  assert.equal(outcome.status, 'unsupported')
  if (outcome.status === 'unsupported') assert.match(outcome.message, /npm install -g @agentic-sdlc-kit\/cli/)
})

test('an unknown command other than `code` is a plain failure, not an unsupported kit', () => {
  const outcome = parseKitCodeSearch('x', 1, '', "kit: unknown command 'explode'\n")
  assert.equal(outcome.status, 'failed')
})

test('stderr never turns a successful run into unsupported', () => {
  const stdout = envelope({ status: 'disabled', reason: 'off' })
  assert.deepEqual(parseKitCodeSearch('x', 0, stdout, OLD_KIT_STDERR), { status: 'disabled', message: 'off' })
})

test('output that is not JSON is never shown as a result', () => {
  assert.equal(parseKitCodeSearch('x', 0, 'kit: command not found').status, 'failed')
})

const malformed: Array<[string, string]> = [
  ['a JSON array', '[]'],
  ['a JSON string', '"ok"'],
  ['an envelope with ok missing', '{"tool":"search","result":{"status":"ok"}}'],
  ['an envelope with no result', '{"ok":true,"tool":"search"}'],
  ['a result with no status', envelope({ result: {} })],
  ['an unknown status', envelope({ status: 'maybe' })],
  ['an ok result with no provenance', envelope({ status: 'ok', result: { notes: [], matches: [] } })],
  [
    'provenance without a boolean dirty',
    envelope({ status: 'ok', result: { provenance: { revision: 'a', dirty: 'no', stale: false }, notes: [], matches: [] } }),
  ],
  [
    'notes that are not all text',
    envelope({ status: 'ok', result: { provenance: { revision: 'a', dirty: false, stale: false }, notes: [1], matches: [] } }),
  ],
  [
    'matches that are not a list',
    envelope({ status: 'ok', result: { provenance: { revision: 'a', dirty: false, stale: false }, notes: [], matches: {} } }),
  ],
  [
    'a match with no label',
    envelope({
      status: 'ok',
      result: { provenance: { revision: 'a', dirty: false, stale: false }, notes: [], matches: [{ id: 'x', kind: 'k' }] },
    }),
  ],
  [
    'a match with a non-text file',
    envelope({
      status: 'ok',
      result: {
        provenance: { revision: 'a', dirty: false, stale: false },
        notes: [],
        matches: [{ id: 'x', kind: 'k', label: 'L', file: 7 }],
      },
    }),
  ],
]
for (const [label, stdout] of malformed) {
  test(`refuses ${label} rather than showing it`, () => {
    assert.equal(parseKitCodeSearch('x', 0, stdout).status, 'failed')
  })
}

test('the version probe is `kit --version`', () => {
  assert.deepEqual(kitVersionArgv(), ['kit', '--version'])
})

// Version comparison is numeric, so 1.9.0 is older than 1.14.0 even though it sorts after it as text.
const versions: Array<[string, 'ok' | 'unsupported']> = [
  ['1.13.0\n', 'unsupported'],
  ['1.9.0\n', 'unsupported'],
  ['1.14.0\n', 'ok'],
  ['1.20.1\n', 'ok'],
  ['2.0.0\n', 'ok'],
]
for (const [stdout, status] of versions) {
  test(`kit ${stdout.trim()} is ${status}`, () => {
    assert.equal(checkKitVersion(0, stdout).status, status)
  })
}

test('an unsupported kit names the installed version and the minimum', () => {
  const check = checkKitVersion(0, '1.13.0\n')
  assert.equal(check.status, 'unsupported')
  if (check.status === 'unsupported') {
    assert.match(check.message, /is 1\.13\.0; 1\.14\.0 or later is needed/)
  }
})

test('a kit that does not run, or prints no version, is unavailable with the install command', () => {
  for (const [exitCode, stdout] of [
    [127, ''],
    [0, 'hello'],
  ] as const) {
    const check = checkKitVersion(exitCode, stdout)
    assert.equal(check.status, 'unavailable')
    if (check.status === 'unavailable') assert.match(check.message, /npm install -g @agentic-sdlc-kit\/cli/)
  }
})

test('should report unsupported for kit work orchestrate when the kit is 2.13.0', () => {
  const check = checkKitVersion(0, '2.13.0\n', KIT_ORCHESTRATE_MIN_VERSION, 'kit work orchestrate')
  assert.equal(check.status, 'unsupported')
  if (check.status === 'unsupported') {
    assert.match(check.message, /is 2\.13\.0; 2\.14\.0 or later is needed for kit work orchestrate/)
  }
})

test('should accept kit 2.14.0 for kit work orchestrate', () => {
  const check = checkKitVersion(0, '2.14.0\n', KIT_ORCHESTRATE_MIN_VERSION, 'kit work orchestrate')
  assert.deepEqual(check, { status: 'ok', version: '2.14.0' })
})
