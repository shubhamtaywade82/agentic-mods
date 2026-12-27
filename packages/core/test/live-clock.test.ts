import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveClock } from '../src/live-clock.js'

function timers() {
  const live = new Set<() => void>()
  return {
    live,
    every: (fn: () => void) => {
      live.add(fn)
      return { cancel: () => void live.delete(fn) }
    },
    fire: async () => {
      for (const fn of [...live]) fn()
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
  }
}

test('starting twice keeps one timer, and it ends itself once nothing is live', async () => {
  const { live, every, fire } = timers()
  const clock = liveClock()
  let isLive = true
  let ticks = 0
  const tick = () => (ticks++, isLive)
  clock.start(every, tick)
  clock.start(every, tick)
  assert.equal(live.size, 1)
  await fire()
  isLive = false
  await fire()
  assert.equal(live.size, 0)
  await fire()
  assert.equal(ticks, 2)
  clock.start(every, tick)
  assert.equal(live.size, 1)
  clock.stop()
  assert.equal(live.size, 0)
})

test('work that starts while a tick is finding none keeps the clock', async () => {
  const { live, every, fire } = timers()
  const clock = liveClock()
  let answer = (_isLive: boolean): void => undefined
  const slow = () => new Promise<boolean>((resolve) => (answer = resolve))
  clock.start(every, slow)
  await fire()
  clock.start(every, slow)
  answer(false)
  await fire()
  assert.equal(live.size, 1)
})

test('a tick that fails leaves the clock running', async () => {
  const { live, every, fire } = timers()
  liveClock().start(every, () => Promise.reject(new Error('refused')))
  await fire()
  assert.equal(live.size, 1)
})
