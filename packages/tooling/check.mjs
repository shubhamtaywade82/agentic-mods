/**
 * The release gate: every check that can run, in order. Stops at the first failure so the earliest
 * problem is the one reported.
 *
 *   node packages/tooling/check.mjs             full gate; the strict typecheck needs engine declarations
 *   node packages/tooling/check.mjs --offline   every check that runs without an engine session (CI)
 *
 * When CI is set, generated files (hook bundles, registry, READMEs) must already match what is
 * committed: a drift is a failure, because the committed bundle is what users install.
 */
import { spawnSync } from 'node:child_process'
import { ROOT, run } from './lib/repo.mjs'

const offline = process.argv.includes('--offline')
const enforceDrift = Boolean(process.env.CI)

/** Each step is a command, or a function that returns true when it passes. */
const steps = [
  ...(offline
    ? []
    : [['typecheck (strict TypeScript)', ['node', 'packages/tooling/typecheck.mjs']]]),
  ['build (bundles, bare-import check)', ['node', 'packages/tooling/build-mods.mjs']],
  ...(enforceDrift ? [['hook bundles match source', () => noDrift('mods')]] : []),
  [
    'installed hooks (Kit pin, no node_modules, Kit decision)',
    ['node', 'packages/tooling/test-installed-hooks.mjs'],
  ],
  ['unit tests (packages/core)', ['node', 'packages/tooling/test-core.mjs']],
  [
    'vendored plugins (drift check + guard rule conformance)',
    ['node', 'packages/tooling/test-vendored.mjs'],
  ],
  [
    'evidence-gate hook end to end (Kit decision for commit, push, PR)',
    ['node', 'packages/tooling/test-evidence-gate-hook.mjs'],
  ],
  [
    'mod-firewall hook end to end (spawned programs, config writes)',
    ['node', 'packages/tooling/test-firewall-hook.mjs'],
  ],
  [
    'incident-timeline hook end to end (strict command profile)',
    ['node', 'packages/tooling/test-incident-hook.mjs'],
  ],
  [
    'guard integrity hooks end to end (redaction failure, who may loosen a gate)',
    ['node', 'packages/tooling/test-guard-integrity-hook.mjs'],
  ],
  [
    'mod behaviour end to end (spinner suffix, trace cancellation, Kit gate fallback)',
    ['node', 'packages/tooling/test-mod-behaviour-hook.mjs'],
  ],
  [
    'one minimum Claude Code version in CI and the docs',
    ['node', '--test', 'packages/tooling/engine-floor.test.mjs'],
  ],
  [
    'release setup cannot publish to npm, go backwards or run a moving action',
    ['node', '--test', 'packages/tooling/release-setup.test.mjs'],
  ],
  [
    'live panes end to end (running calls, clock, files, opening by itself)',
    ['node', 'packages/tooling/test-live-panes-hook.mjs'],
  ],
  [
    'rfe pane end to end (follows edits, age of answers, setup steps, never delays a call)',
    ['node', 'packages/tooling/test-rfe-pane-hook.mjs'],
  ],
  [
    'kit-bridge to pr-readiness end to end (constitution verdict)',
    ['node', 'packages/tooling/test-kit-bridge-hook.mjs'],
  ],
  ['lint (JavaScript tooling)', ['./node_modules/.bin/eslint', '.']],
  [
    'validate (engine validator, command checks)',
    ['node', 'packages/tooling/validate-mods.mjs', ...(offline ? ['--offline'] : [])],
  ],
  ['validate (capability manifests)', ['node', 'scripts/validate-capabilities.mjs']],
  [
    'capability manifests match the hooks bundles',
    ['node', '--test', 'packages/tooling/capability-manifests.test.mjs'],
  ],
  ['registry, marketplace and READMEs', ['node', 'packages/tooling/generate-registry.mjs']],
  [
    'README counts match the registry, README defines its terms',
    ['node', '--test', 'packages/tooling/readme-counts.test.mjs'],
  ],
  [
    'docs and presets claim only what the code does',
    ['node', '--test', 'packages/tooling/docs-claims.test.mjs'],
  ],
  [
    'retired mods leave nothing behind',
    ['node', '--test', 'packages/tooling/retired-mods.test.mjs'],
  ],
  ...(enforceDrift
    ? [['registry and READMEs match committed', () => noDrift('registry', 'mods')]]
    : []),
  ...(offline ? [] : [['marketplace (engine validator)', ['claude', 'plugin', 'validate', '.']]]),
]

/** True when no tracked or untracked file under the given paths differs from the commit. */
function noDrift(...paths) {
  const result = spawnSync('git', ['status', '--porcelain', '--', ...paths], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    process.stdout.write(`${result.stderr}`)
    return false
  }
  const changed = result.stdout.trim()
  if (changed !== '') process.stdout.write(`generated files differ from the commit:\n${changed}\n`)
  return changed === ''
}

let allOk = true
for (const [label, step] of steps) {
  let ok
  if (typeof step === 'function') {
    ok = step()
  } else {
    const [command, ...args] = step
    const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', timeout: 900_000 })
    ok = result.status === 0
    if (!ok) process.stdout.write(`${result.stdout}${result.stderr}`)
  }
  allOk = run(label, { ok }) && allOk
  if (!ok) break
}
process.exit(allOk ? 0 : 1)
