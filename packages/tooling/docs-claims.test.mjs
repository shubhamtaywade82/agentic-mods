/**
 * What the docs and presets claim must be what the code does: test selection only for the
 * languages test-impact reads (B3), command rows that match the commands (C3), and one script
 * that writes plugins/ (C4).
 *
 *   node --test packages/tooling/docs-claims.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT } from './lib/repo.mjs'

const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')
const readme = read('README.md')
const presets = readdirSync(join(ROOT, 'presets')).map((name) => JSON.parse(read('presets', name)))

// The adapters test-impact asks whether a file is a test, and the presets named for each language.
const SELECTED = new Set(
  [...read('mods', 'test-impact', 'src', 'register.tsx').matchAll(/ADAPTERS\.(\w+)\.isTestFile/g)].map(
    (found) => found[1],
  ),
)
const LANGUAGE_OF = {
  'node-typescript': 'javascript',
  rails: 'ruby',
  python: 'python',
  go: 'go',
  rust: 'rust',
  dotnet: 'dotnet',
  'java-spring': 'java',
}
const CLAIMS_SELECTION = /test selection|pytest selection/i

test('only a language test-impact reads is offered test selection', () => {
  assert.deepEqual([...SELECTED].sort(), ['javascript', 'ruby'])
  for (const { id, description } of presets) {
    const row = readme.split('\n').find((line) => line.startsWith(`| ${id} `)) ?? ''
    for (const [where, text] of [
      [`presets/${id}.json`, description],
      [`README row ${id}`, row],
    ]) {
      if (CLAIMS_SELECTION.test(text)) assert.ok(SELECTED.has(LANGUAGE_OF[id]), `${where}: ${text}`)
    }
  }
})

const commandRow = (name) => {
  const row = readme.split('\n').find((line) => line.startsWith(`| \`/${name} `)) ?? ''
  return (row.split('`')[1] ?? '').replace(`/${name} `, '').split(' ')[0].split('\\|')
}

const described = (mod, name) => {
  const source = read('mods', mod, 'src', 'register.tsx')
  const found = new RegExp(`name: '${name}',\\s*description:\\s*'([^']*)'`).exec(source)
  return found?.[1] ?? ''
}

for (const [mod, name] of [
  ['workflow-conductor', 'workflow'],
  ['tdd-conductor', 'tdd-cycle'],
]) {
  test(`the README row for /${name} lists the subcommands the mod describes`, () => {
    const usage = described(mod, name)
    const listed = [...usage.matchAll(new RegExp(`/${name} ([a-z|]+)`, 'g'))].flatMap((found) =>
      found[1].split('|'),
    )
    assert.ok(listed.length > 0, usage)
    assert.deepEqual([...commandRow(name)].sort(), [...new Set(listed)].sort())
  })
}

test('one script writes plugins/, and the docs name it', () => {
  assert.equal(existsSync(join(ROOT, 'packages', 'tooling', 'sync-sdlc-kit.mjs')), false)
  for (const file of [['README.md'], ['docs', 'architecture.md']]) {
    const text = read(...file)
    assert.doesNotMatch(text, /sync-sdlc-kit\.mjs/, file.join('/'))
    assert.match(text, /scripts\/sync-vendored-plugins\.mjs/, file.join('/'))
  }
})
