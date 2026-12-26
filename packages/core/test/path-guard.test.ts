// The repository's config may protect more files. It may not unprotect the default secret files.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseConfig } from '../src/config'
import { isProtectedPath } from '../src/paths'

const protectedBy = (guard: Record<string, unknown>) => {
  const { protectedPaths, protectedExceptions } = parseConfig({ guard }).value.guard
  return (path: string) => isProtectedPath(path, protectedPaths, protectedExceptions)
}

test('an empty protectedPaths list still protects the default secret files', () => {
  const guarded = protectedBy({ protectedPaths: [] })
  assert.equal(guarded('.env'), true)
  assert.equal(guarded('config/master.key'), true)
  assert.equal(guarded('src/app.ts'), false)
})

test('a catch-all exception does not open the default secret files', () => {
  const guarded = protectedBy({ protectedExceptions: ['**'] })
  assert.equal(guarded('.env'), true)
  assert.equal(guarded('deploy/id_rsa'), true)
  assert.equal(guarded('.env.example'), false)
})

test('added paths are protected, and an exception may release what the config added', () => {
  const guarded = protectedBy({
    protectedPaths: ['**/*.secret'],
    protectedExceptions: ['**/fixtures/**'],
  })
  assert.equal(guarded('a.secret'), true)
  assert.equal(guarded('test/fixtures/a.secret'), false)
  assert.equal(guarded('.env'), true)
})
