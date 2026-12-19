// scripts/vendored-rules.test.ts
//
// The 13 safety rules the Kit added to sdlc-guard and secret-guard after the old pin
// (2094bac), checked against the VENDORED copy in plugins/. One case per rule, at the pure
// policy layer the copy exports. These cases say which behaviour must be present; the Kit's
// own test suite at the pinned commit stays the full specification and also runs against
// these bytes in CI (.github/workflows/vendored-sync.yml, job kit-tests).
//
// Rules decided inside the hook registration (register.ts) need the host runtime, so they are
// covered there, by these Kit tests:
//   rule 3 (unknown lock = locked)   sdlc-guard tests/control-plane-register.test.ts,
//                                    tests/control-plane-bash-register.test.ts
//   rule 4 (unknown target / error)  sdlc-guard tests/register.test.ts, control-plane-tamper*.test.ts
//   rule 11 (withhold unverified)    secret-guard tests/tool-result-fail-closed.test.ts
//   rule 12 (non-text fields)        secret-guard tests/tool-result-fail-closed.test.ts
//   rule 13 (ignorePaths logged)     secret-guard tests/register.test.ts
//
// Bundled with esbuild and run by Node's test runner (packages/tooling/test-vendored.mjs).

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decideBash } from '../plugins/sdlc-guard/policies/decision'
import { decideBashWrites, scanBashWrites } from '../plugins/sdlc-guard/policies/bash-control-plane'
import { decideControlPlaneWrite } from '../plugins/sdlc-guard/policies/write-guard'
import {
  DEFAULT_REDACTION_POLICY,
  redactSecrets,
  unverifiedMarker,
} from '../plugins/secret-guard/policies/detect'

const ASK = { interactive: true }
const HEADLESS = { interactive: false }
const unlocked = (): boolean => false
const locked = (): boolean => true

function bash(command: string, context = ASK, lockedFor = unlocked): string {
  return decideBashWrites(scanBashWrites(command), lockedFor, context).kind
}

describe('sdlc-guard: control-plane writes (Edit/Write/NotebookEdit)', () => {
  test('rule 1: writes to .ai-kit/** ask interactively and deny headless', () => {
    assert.equal(decideControlPlaneWrite('.ai-kit/state/run.json', ASK, false).kind, 'ask')
    assert.equal(decideControlPlaneWrite('.ai-kit/state/run.json', HEADLESS, false).kind, 'deny')
  })

  test('rule 2: criteria-lock.json is governed before any lock exists', () => {
    assert.equal(
      decideControlPlaneWrite('docs/plans/F-1/criteria-lock.json', ASK, false).kind,
      'ask',
    )
  })

  test('rule 3: a plan or spec write is free before its lock and governed after it', () => {
    assert.equal(decideControlPlaneWrite('docs/plans/F-1/plan.json', ASK, false).kind, 'allow')
    assert.equal(decideControlPlaneWrite('docs/plans/F-1/plan.json', ASK, true).kind, 'ask')
    const spec = 'docs/specifications/features/F-1/spec.md'
    assert.equal(decideControlPlaneWrite(spec, HEADLESS, true).kind, 'deny')
  })

  test('rule 5: Claude settings files are governed, in the repo or the user home', () => {
    assert.equal(decideControlPlaneWrite('.claude/settings.json', ASK, false).kind, 'ask')
    assert.equal(decideControlPlaneWrite('.claude/settings.local.json', ASK, false).kind, 'ask')
    assert.equal(
      decideControlPlaneWrite('/home/dev/.claude/settings.json', HEADLESS, false, true).kind,
      'deny',
    )
  })

  test('rule 6: the global kit config outside the repo is governed', () => {
    const target = '/home/dev/.config/agentic-sdlc-kit/config.yml'
    assert.equal(decideControlPlaneWrite(target, ASK, false, true).kind, 'ask')
  })

  test('ordinary source files stay free', () => {
    assert.equal(decideControlPlaneWrite('src/index.ts', HEADLESS, true).kind, 'allow')
  })
})

describe('sdlc-guard: control-plane writes through Bash', () => {
  test('rule 7: a shell write into kit state is governed', () => {
    assert.equal(bash('echo forged > .ai-kit/state/run.json'), 'ask')
    assert.equal(bash('cp /tmp/x docs/plans/F-1/criteria-lock.json', HEADLESS), 'deny')
    assert.equal(bash('tee docs/plans/F-1/plan.json < /tmp/x', ASK, locked), 'ask')
  })

  test('rule 8: relocating kit state through KIT_STATE_DIR or XDG_CONFIG_HOME is governed', () => {
    assert.equal(bash('KIT_STATE_DIR=/tmp/forged kit next'), 'ask')
    assert.equal(bash('env XDG_CONFIG_HOME=/tmp/forged kit next', HEADLESS), 'deny')
  })

  test('reads stay free', () => {
    assert.equal(bash('cat .ai-kit/state/run.json', HEADLESS), 'allow')
  })
})

describe('sdlc-guard: human-only kit commands', () => {
  test('rule 9: accept-changes, feature accept, lesson and tune decisions need a human', () => {
    for (const command of [
      'kit accept-changes',
      'kit feature accept F-1 --by me',
      'kit lesson activate L-1 --by me',
      'kit lesson deactivate L-1 --by me',
      'kit tune apply T-1 --by me',
      'kit tune reject T-1 --by me',
      'kit tune keep T-1 --by me',
      'kit tune revert T-1 --by me',
    ]) {
      assert.equal(decideBash(command, ASK).kind, 'deny', command)
      assert.equal(decideBash(command, HEADLESS).kind, 'deny', command)
    }
  })

  test('rule 9a: a human-only kit command is refused in Bash even interactively, and says why', () => {
    // Kit ADR-0040 / PORT-10 (Kit v2.9.0 decision.ts): Bash never gets an approval prompt for
    // a human-only operation; the human runs it through the Kit MCP operation instead.
    for (const context of [ASK, HEADLESS]) {
      const decision = decideBash('kit accept-changes', context)
      assert.equal(decision.kind, 'deny')
      assert.match(decision.kind === 'deny' ? decision.reason : '', /kit\.human-only/)
      assert.match(decision.kind === 'deny' ? decision.reason : '', /Direct Bash invocation is refused/)
    }
  })

  test('rule 9b: agent-callable kit commands are not human-only', () => {
    for (const command of ['kit next', 'kit status', 'kit lesson list', 'kit elicit F-1']) {
      assert.equal(decideBash(command, HEADLESS).kind, 'allow', command)
    }
  })

  test('rule 10: elicit --exempt and every runner spelling reach the same rule', () => {
    for (const command of [
      'kit elicit F-1 --exempt',
      'npx kit accept-changes',
      'pnpm kit tune apply T-1 --by me',
      'node node_modules/.bin/kit lesson activate L-1 --by me',
    ]) {
      assert.equal(decideBash(command, HEADLESS).kind, 'deny', command)
    }
  })
})

describe('secret-guard: redaction is complete or withheld', () => {
  test('rule 11: every copy of a detected value is redacted, and a withheld marker exists', () => {
    // Built at runtime so secret scanners do not flag a test fixture; it is not a real credential.
    const secret = ['Zq7x', 'Vv93', 'kLmP', '2rT8'].join('')
    const text = `password = "${secret}"\nlater the same value appears bare: ${secret}\n`
    const result = redactSecrets(text, DEFAULT_REDACTION_POLICY, 'tool-output')
    assert.equal(result.redactedText.includes(secret), false)
    assert.equal(result.status, 'redacted')
    assert.match(unverifiedMarker(), /WITHHELD/)
  })
})
