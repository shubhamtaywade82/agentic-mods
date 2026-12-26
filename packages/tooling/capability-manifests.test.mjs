// Every mod's manifest says what its installed bundle does.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { capabilityProblems, observedCapabilities } from '../../scripts/lib/capabilities.mjs'
import { ROOT, listMods } from './lib/repo.mjs'

test('the reader sees events and access, and a wrong manifest is reported', () => {
  const observed = observedCapabilities(
    'on("tool.call", async ($) => $.process.run(["git"])); x.on("no"); await $2.fs.write(p, t)',
  )
  assert.deepEqual(observed, {
    hooks: ['tool.call'],
    reads: false,
    writes: true,
    executes: true,
    network: false,
  })
  assert.equal(capabilityProblems({ hooks: ['tool.check'] }, observed).length, 4)
})

test('every mod manifest agrees with its hooks bundle', () => {
  const wrong = []
  for (const mod of listMods()) {
    const bundle = readFileSync(join(mod.dir, 'hooks', 'register.js'), 'utf8')
    const manifest = JSON.parse(
      readFileSync(join(mod.dir, '.claude-plugin', 'capabilities.json'), 'utf8'),
    )
    const problems = capabilityProblems(manifest.capabilities, observedCapabilities(bundle))
    if (problems.length > 0) wrong.push(`${mod.name}: ${problems.join('; ')}`)
  }
  assert.deepEqual(wrong, [], `${ROOT}: ${wrong.length} manifest(s) disagree`)
})

test('a mod that starts programs is reviewed and holds a fixed grant', () => {
  const policy = readFileSync(join(ROOT, 'packages', 'core', 'src', 'launch-policy.ts'), 'utf8')
  const table = policy.split('export const GRANTS')[1]?.split('\n}\n')[0] ?? ''
  const granted = [...table.matchAll(/^ {2}'?([a-z-]+)'?: \{/gm)].map((found) => found[1])
  const running = listMods()
    .map(({ dir }) =>
      JSON.parse(readFileSync(join(dir, '.claude-plugin', 'capabilities.json'), 'utf8')),
    )
    .filter((manifest) => manifest.capabilities.process.execute)
  assert.ok(running.length > 0)
  for (const { name, trust } of running) {
    assert.ok(['reviewed', 'trusted'].includes(trust.level), `${name}: ${trust.level}`)
    assert.ok(granted.includes(name), `${name} starts programs without a grant in launch-policy.ts`)
  }
})

test('the documented rule for starting programs is the one that is checked', () => {
  const doc = readFileSync(join(ROOT, 'docs', 'CAPABILITY_MANIFEST.md'), 'utf8')
  assert.doesNotMatch(doc, /requires `trust\.level: trusted`/)
  assert.doesNotMatch(doc, /Not enforced: `process\.execute/)
  assert.match(doc, /`process\.execute: true` requires `trust\.level: reviewed`/)
})
