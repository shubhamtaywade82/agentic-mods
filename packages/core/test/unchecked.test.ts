// What a hook's `.catch` adds to a call that went on without the hook's check.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { noteUnchecked } from '../src/unchecked.js'

const NOTE = 'some-mod: not checked'

test('noteUnchecked: a call that went through says it went unchecked, after what was there', () => {
  const ran = { result: 'ok', context: ['first'] }
  assert.deepEqual(noteUnchecked(ran, NOTE), { result: 'ok', context: ['first', NOTE] })
  assert.deepEqual(ran.context, ['first'])
})

test('noteUnchecked: a refused or errored call changed nothing, so it gets no note', () => {
  const refused = { deny: 'no' }
  const errored = { isError: true as const, text: 'no such file' }
  assert.equal(noteUnchecked(refused, NOTE), refused)
  assert.equal(noteUnchecked(errored, NOTE), errored)
})
