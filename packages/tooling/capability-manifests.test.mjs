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
