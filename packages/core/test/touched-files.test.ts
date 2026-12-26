import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileLines, linkFiles, touchFile, type TouchedFile } from '../src/touched-files.js'

const touch = (path: string, changed = false) => ({ path, changed, agentId: 'main' })
const add = (files: readonly TouchedFile[], ...paths: string[]) =>
  paths.reduce<TouchedFile[]>((all, path) => touchFile(all, touch(path)), [...files])

test('a file is listed once, newest last, and stays changed after a later read', () => {
  let files = add([], 'a.ts', 'b.ts')
  files = touchFile(files, touch('a.ts', true))
  files = touchFile(files, { ...touch('a.ts'), agentId: 'a1' })
  assert.deepEqual(files, [
    { path: 'b.ts', changed: false, agents: ['main'], imports: [] },
    { path: 'a.ts', changed: true, agents: ['main', 'a1'], imports: [] },
  ])
})

test('the list is bounded, oldest first', () => {
  const files = add([], ...Array.from({ length: 100 }, (_, i) => `f${i}.ts`))
  assert.equal(files.length, 40)
  assert.equal(files.at(-1)?.path, 'f99.ts')
})

test('links come from TypeScript imports and Ruby constants', () => {
  const files = linkFiles(
    add([], 'src/a.ts', 'src/b.ts', 'app/models/user.rb', 'app/services/signup.rb', 'x.md'),
    new Map([
      ['src/a.ts', "import { b } from './b'"],
      ['app/models/user.rb', 'class User; end'],
      ['app/services/signup.rb', 'User.new'],
    ]),
  )
  const imports = Object.fromEntries(files.map((file) => [file.path, file.imports]))
  assert.deepEqual(imports['src/a.ts'], ['src/b.ts'])
  assert.deepEqual(imports['app/services/signup.rb'], ['app/models/user.rb'])
  assert.deepEqual(imports['x.md'], [])
})

test('a file whose source was not read keeps the links it had', () => {
  const linked = add([], 'a.ts', 'b.ts').map((file) =>
    file.path === 'a.ts' ? { ...file, imports: ['b.ts'] } : file,
  )
  assert.deepEqual(linkFiles(linked, new Map([['b.ts', '']]))[0]?.imports, ['b.ts'])
})

test('imports nest, a second mention is not expanded, a cycle ends, the rest follow', () => {
  const file = (path: string, ...imports: string[]): TouchedFile => ({
    path,
    changed: false,
    agents: [],
    imports,
  })
  const lines = fileLines([
    file('a', 'b', 'c'),
    file('b', 'c'),
    file('c', 'b'),
    file('loop1', 'loop2'),
    file('loop2', 'loop1'),
    file('alone'),
  ])
  assert.deepEqual(
    lines.map((line) => `${line.prefix}${line.file.path}${line.isRepeat ? ' (above)' : ''}`),
    [
      'a',
      '├─▶ b',
      '│   └─▶ c',
      '│       └─▶ b (above)',
      '└─▶ c (above)',
      'loop1',
      '└─▶ loop2',
      '    └─▶ loop1 (above)',
      'alone',
    ],
  )
})
