import { test } from 'node:test'
import assert from 'node:assert/strict'
import { standingOf } from '../src/listed-agents.js'

test('only an end the engine names ends an agent', () => {
  const standing = (status: string) => standingOf([{ id: 'a', status }], 'a')
  for (const status of ['pending', 'running', 'waiting', 'a status added later'])
    assert.equal(standing(status), 'live', status)
  assert.equal(standing('idle'), 'completed')
  assert.equal(standing('completed'), 'completed')
  assert.equal(standing('failed'), 'failed')
  assert.equal(standing('killed'), 'cancelled')
})

test('an agent the list leaves out is unlisted, not ended', () => {
  assert.equal(standingOf([], 'a'), 'unlisted')
  assert.equal(standingOf([{ id: 'b', status: 'completed' }], 'a'), 'unlisted')
})
