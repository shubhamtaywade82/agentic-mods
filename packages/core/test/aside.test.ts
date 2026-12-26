import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aside } from '../src/aside.js'

test('work that succeeds answers its value and notes nothing', async () => {
  const notes: string[] = []
  assert.equal(
    await aside(
      async () => 7,
      (text) => void notes.push(text),
    ),
    7,
  )
  assert.deepEqual(notes, [])
})

test('work that throws or rejects is noted without its secrets, and never rejects', async () => {
  const notes: string[] = []
  const note = (text: string) => void notes.push(text)
  const boom = () => {
    throw new Error(`bad ghp_${'a1B2'.repeat(9)}`)
  }
  assert.equal(await aside(boom, note), undefined)
  assert.equal(await aside(async () => boom(), note), undefined)
  assert.deepEqual(notes, Array(2).fill('drawing failed: Error: bad [redacted]'))
})

test('a note that fails is dropped too', async () => {
  const fail = () => {
    throw new Error('boom')
  }
  assert.equal(await aside(fail, fail), undefined)
})
