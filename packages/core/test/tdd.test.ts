import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { classifyFailure } from '../src/tdd.ts'

describe('classifyFailure', () => {
  it('treats AssertionError quoting ENOENT as behavioral', () => {
    const out =
      "AssertionError: expected [Function] to throw error matching /no longer exists/ but got 'spawn rails-ai-context ENOENT'"
    assert.equal(classifyFailure(out, ''), 'behavioral')
  })

  it('treats raw ENOENT and module/syntax errors as environment', () => {
    assert.equal(classifyFailure('', 'Error: spawn rails-ai-context ENOENT'), 'environment')
    assert.equal(classifyFailure('', "Cannot find module './missing'"), 'environment')
    assert.equal(classifyFailure('', 'SyntaxError: Unexpected token'), 'environment')
    assert.equal(classifyFailure('error TS2304: Cannot find name x', ''), 'environment')
  })

  it('returns unknown when no test files ran', () => {
    assert.equal(classifyFailure('No test files found, exiting with code 1', ''), 'unknown')
  })
})
