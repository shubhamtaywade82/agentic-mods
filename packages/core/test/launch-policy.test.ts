// A grant covers what the mod's source starts, and every mod that starts something has one.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { NATIVE_MODS, VENDORED_PLUGINS } from '../src/native'
import { declaredCommands, declaredHosts, grantCovers, grantOf } from '../src/launch-policy'

function sourcesOf(folder: string): string {
  if (!existsSync(folder)) return ''
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n')
}

test('every mod of this repository that starts or reaches something has a grant for it', () => {
  const folders = [
    ...NATIVE_MODS.map((mod) => [mod, join('mods', mod, 'src')] as const),
    ...VENDORED_PLUGINS.map((mod) => [mod, join('plugins', mod, 'hooks')] as const),
  ]
  for (const [mod, folder] of folders) {
    const source = sourcesOf(folder)
    const grant = grantOf(mod)
    if (/\$\.process\.(run|spawn|open)\(/.test(source)) {
      assert.ok(grant.programs !== undefined || grant.commandsIn !== undefined, `${mod} starts`)
    }
    if (/\$\.http\.fetch\(/.test(source)) assert.ok(grant.declaredHosts, `${mod} reaches`)
  }
})

test('declared commands match word for word', () => {
  const verify = grantOf('verify')
  assert.equal(grantCovers(verify, ['npm', 'test'], [['npm', 'test']]), true)
  assert.equal(grantCovers(verify, ['npm', 'test', '--', '-x'], [['npm', 'test']]), false)
  const tdd = grantOf('tdd-conductor')
  assert.equal(grantCovers(tdd, ['npx', 'vitest', 'a.ts'], [['npx', 'vitest']]), true)
  assert.equal(grantCovers(tdd, ['npx', 'vitest', '--eval'], [['npx', 'vitest']]), false)
  assert.equal(grantCovers(grantOf('trace'), ['git', 'status'], []), false)
})

test('operator files are read by their own shapes, and bad ones declare nothing', () => {
  assert.deepEqual(declaredCommands('regression.json', { commands: { a: ['x'] } }), [['x']])
  assert.deepEqual(declaredCommands('compat.json', { a: ['y', 'z'], b: 'no' }), [['y', 'z']])
  assert.deepEqual(declaredCommands('tdd.json', { command: ['t'] }), [['t']])
  assert.deepEqual(declaredCommands('tdd.json', null), [])
  assert.deepEqual(declaredHosts([{ url: 'https://a.test:8443/p' }, { url: 'no' }, 3]), [
    'a.test:8443',
  ])
})
