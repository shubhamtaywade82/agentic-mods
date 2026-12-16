// packages/core/test/theme.owner.test.ts
//
// SPEC T5.2 — single theme owner (§8.1).
// Concurrent `$.theme.set` calls are coordinated, never overwritten.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createThemeOwner, type ThemeAttributes } from '../src/theme.js'

const THEME_A: ThemeAttributes = { colors: { primary: 'red' } }
const THEME_B: ThemeAttributes = { colors: { primary: 'blue' } }

test('theme.owner: first set establishes version 1', () => {
  const owner = createThemeOwner()
  const r = owner.set(THEME_A)
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal(r.version, 1)
  assert.deepEqual(r.current, THEME_A)
  assert.deepEqual(owner.get(), { version: 1, current: THEME_A })
})

test('theme.owner: later set advances the version', () => {
  const owner = createThemeOwner()
  owner.set(THEME_A)
  const r = owner.set(THEME_B)
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.equal(r.version, 2)
  assert.deepEqual(r.current, THEME_B)
})

test('theme.owner: a stale (out-of-order) set is refused and does not overwrite', () => {
  const owner = createThemeOwner()
  owner.set(THEME_A)
  owner.set(THEME_B)
  const stale = owner.set(THEME_A, 1)
  assert.equal(stale.ok, false)
  if (stale.ok) return
  assert.equal(stale.reason, 'stale')
  assert.deepEqual(owner.get().current, THEME_B)
  assert.equal(owner.get().version, 2)
})

test('theme.owner: an invalid (empty) set is refused', () => {
  const owner = createThemeOwner()
  const r = owner.set({} as ThemeAttributes)
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.equal(r.reason, 'invalid')
  assert.equal(owner.get().version, 0)
})

test('theme.owner: sequential sets never lose the latest', () => {
  const owner = createThemeOwner()
  for (let i = 0; i < 5; i++) {
    owner.set({ n: i })
  }
  assert.deepEqual(owner.get().current, { n: 4 })
  assert.equal(owner.get().version, 5)
})