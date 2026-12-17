/**
 * SKILL-018: the counts the README states must match registry/native-mods.json, by kind and in
 * total, and the README must define the words it uses for kinds of mod. The registry is generated
 * from the mods' own manifests and checked for drift in CI, so it is the source of truth here.
 *
 *   node --test packages/tooling/readme-counts.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT } from './lib/repo.mjs'
import { missingDefinitions, readmeCountProblems, registryCounts } from './lib/readme-counts.mjs'

const entry = (name, path) => ({ name, version: '0.1.0', description: name, path })
const registry = {
  mods: [
    entry('a', 'mods/a'),
    entry('b', 'mods/b'),
    entry('c', 'mods/c'),
    entry('sdlc-guard', 'plugins/sdlc-guard'),
  ],
}

test('registryCounts counts native mods and vendored Kit plugins by path', () => {
  assert.deepEqual(registryCounts(registry), {
    native: 3,
    vendored: 1,
    total: 4,
    vendoredNames: ['sdlc-guard'],
  })
})

test('registryCounts refuses an entry outside mods/ and plugins/', () => {
  assert.throws(() => registryCounts({ mods: [entry('x', 'elsewhere/x')] }), /elsewhere\/x/)
})

test('a README whose counts match has no problems', () => {
  const readme = [
    'All 3 native mods plus 1 vendored Kit plugins (4 registry entries).',
    '## Mods (3 native + 1 vendored Kit plugins = 4 registry entries)',
  ].join('\n')
  assert.deepEqual(readmeCountProblems(readme, registryCounts(registry)), [])
})

test('a wrong native, vendored or total count is reported with the line', () => {
  const readme = '## Mods (47 native + 2 vendored Kit plugins = 49 registry entries)'
  const problems = readmeCountProblems(readme, registryCounts(registry))
  assert.equal(problems.length, 3)
  assert.match(problems[0], /native: README says 47, registry has 3/)
  assert.match(problems[1], /vendored: README says 2, registry has 1/)
  assert.match(problems[2], /total: README says 49, registry has 4/)
})

test('a README that states no count at all is a problem, not a pass', () => {
  assert.deepEqual(readmeCountProblems('No numbers here.', registryCounts(registry)), [
    'README states no native, vendored or total count',
  ])
})

test('the vendored plugin list in the README must name exactly the registry plugins', () => {
  const ok = 'One runtime plugin comes from `x`, pinned: `sdlc-guard`. They are used as they are.'
  assert.deepEqual(readmeCountProblems(ok + '\n4 registry entries', registryCounts(registry)), [])
  const extra = 'Two runtime plugins come from `x`, pinned: `sdlc-guard` and `model-router`. They'
  const problems = readmeCountProblems(extra + '\n4 registry entries', registryCounts(registry))
  assert.equal(problems.length, 2)
  assert.match(problems[0], /vendored: README says 2, registry has 1/)
  assert.match(problems[1], /vendored list: README names model-router, not in the registry/)
})

test('missingDefinitions lists the terms a README does not define', () => {
  assert.deepEqual(missingDefinitions('- **Native mod:** built here.'), [
    'Active mod',
    'Integrated local mod',
    'Vendored Kit plugin',
  ])
})

test('this README matches the registry and defines its terms', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  const counts = registryCounts(
    JSON.parse(readFileSync(join(ROOT, 'registry', 'native-mods.json'), 'utf8')),
  )
  assert.deepEqual(readmeCountProblems(readme, counts), [])
  assert.deepEqual(missingDefinitions(readme), [])
})
