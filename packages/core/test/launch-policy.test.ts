// A grant covers what the mod's source starts, and every mod that starts something has one.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  CHECK_GRANT_SCRIPT,
  MINT_APPROVAL_SCRIPT,
} from '../../../plugins/sdlc-guard/policies/approval-prompt'
import { kitContextArgv, CHANGED_FILES_ARGVS } from '../src/kit-context'
import { kitStateRootArgv } from '../src/kit-state-root'
import { kitTddGateArgv } from '../src/kit-tdd'
import { NATIVE_MODS, VENDORED_PLUGINS } from '../src/native'
import { kitReviewVerdictArgv } from '../src/review-status'
import { kitCodeSearchArgv, kitVersionArgv } from '../src/rfe-live'
import { declaredCommands, declaredHosts, grantCovers, grantOf } from '../src/launch-policy'

function sourcesOf(folder: string): string {
  if (!existsSync(folder)) return ''
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n')
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

test('every mod of this repository that starts or reaches something has a grant for it', () => {
  const folders = [
    ...NATIVE_MODS.map((mod) => [mod, join('mods', mod, 'src')] as const),
    ...VENDORED_PLUGINS.map((mod) => [mod, join('plugins', mod, 'hooks')] as const),
  ]
  for (const [mod, folder] of folders) {
    const source = sourcesOf(folder)
    const grant = grantOf(mod)
    if (/\$\.process\s*\.(run|spawn|open)\(/.test(source)) {
      const starts = [grant.commands, grant.commandsIn, grant.nodeScripts].some(
        (part) => part !== undefined,
      )
      assert.ok(starts, `${mod} starts`)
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

test('each command the core builds for a mod is covered by its grant', () => {
  const built: Array<readonly [string, readonly string[]]> = [
    ...CHANGED_FILES_ARGVS.map((argv) => ['kit-bridge', argv] as const),
    ['kit-bridge', kitContextArgv([])],
    ['kit-bridge', kitContextArgv(['a.ts', 'b.ts'])],
    ['kit-bridge', kitVersionArgv()],
    ['kit-bridge', kitReviewVerdictArgv('R-1') ?? []],
    ['rfe-explorer', kitVersionArgv()],
    ['rfe-explorer', kitStateRootArgv()],
    ['rfe-explorer', kitCodeSearchArgv('who calls "x" -y', '.')],
    ['tdd-conductor', kitStateRootArgv()],
    ['tdd-conductor', kitVersionArgv()],
    ['tdd-conductor', kitTddGateArgv()],
    ['tdd-conductor', kitTddGateArgv('lockdown')],
  ]
  for (const [mod, argv] of built) {
    assert.equal(grantCovers(grantOf(mod), argv, []), true, `${mod}: ${argv.join(' ')}`)
  }
})

test('a granted name buys no option that starts a program', () => {
  for (const argv of [
    ['git', '-c', 'alias.x=!sh', 'x'],
    ['git', '--exec-path=/tmp', 'status'],
    ['git', '-C', '-c', 'status'],
    ['git', 'worktree', 'add', '/tmp/x'],
  ]) {
    assert.equal(grantCovers(grantOf('worktree-orchestrator'), argv, []), false, argv.join(' '))
  }
})

test('sdlc-guard starts its feature-lock probe and the two pinned node scripts, and nothing else', () => {
  const hooks = sourcesOf(join('plugins', 'sdlc-guard', 'hooks'))
  const inline = [...hooks.matchAll(/'node',\s*'-e',\s*([A-Z_]+)/g)].map((match) => match[1])
  assert.equal(
    hooks.match(/'node'/g)?.length ?? 0,
    inline.length,
    'every node start is a -e script',
  )
  assert.deepEqual([...new Set(inline)].sort(), ['CHECK_GRANT_SCRIPT', 'MINT_APPROVAL_SCRIPT'])
  const grant = grantOf('sdlc-guard')
  assert.equal(grantCovers(grant, ['test', '-e', '/p/criteria-lock.json'], []), true)
  assert.equal(grantCovers(grant, ['test', '-e'], []), false)
  assert.equal(grantCovers(grant, ['test', '-f', '/p'], []), false)
})

test('the sdlc-guard node -e scripts are the vendored approval scripts, pinned by digest', () => {
  const pinned = [CHECK_GRANT_SCRIPT, MINT_APPROVAL_SCRIPT].map((script) => sha256(script)).sort()
  assert.deepEqual(pinned, [
    '0db86e5b9b3a66494d237a9c82064dc913fc313aa431fea44c715aa767aa5bc5',
    'b4549e6964862046a4f09375e6758929b4d4da601ada0a3e49542194de9a5e5a',
  ])
  const grant = grantOf('sdlc-guard')
  assert.equal(grant.nodeScripts, true)
  assert.equal(grantCovers(grant, ['node', '-e', 'process.exit(0)'], []), false)
  assert.equal(grantCovers(grant, ['node', '-e', `${MINT_APPROVAL_SCRIPT}\n`], []), false)
})
