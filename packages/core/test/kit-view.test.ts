// The kit-bridge view: the band, the pane order and the doctor diagnosis. The rule under test is
// that an unavailable, failing or unknown verdict is never drawn the way a pass is drawn.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { kitBandSegments, kitDoctorLines, kitLook, rulesBlockingFirst, type KitDoctorFacts } from '../src/kit-view'

const READY: KitDoctorFacts = {
  kitVersion: '2.0.0',
  kitError: null,
  profilePresent: true,
  verdict: { verdict: 'pass', reason: '3 rule(s) pass' },
  fetchStatus: 'ready',
  fetchedAt: '2026-12-12T18:00:00.000Z',
  fetchReason: null,
  changedFiles: 2,
}

test('only a pass draws in the success tone', () => {
  assert.equal(kitLook('pass').tone, 'success')
  assert.notEqual(kitLook('unavailable').tone, 'success')
  assert.notEqual(kitLook('failing').tone, 'success')
  assert.notEqual(kitLook('not-required').tone, 'success')
})

test('a failing verdict draws as an error, not as the neutral look it had before', () => {
  assert.equal(kitLook('failing').tone, 'error')
  assert.equal(kitLook('failing').glyph, '✗')
})

test('an unknown verdict word draws as unavailable, never as a pass', () => {
  const look = kitLook('PASS')
  assert.notEqual(look.tone, 'success', 'the match is exact: an uppercase word is not a kit verdict')
  assert.equal(kitLook('something-new').tone, 'warning')
})

test('blocking rules come first and the kit order is kept inside each group', () => {
  const rules = [
    { id: 'A', mode: 'advisory' },
    { id: 'B', mode: 'blocking' },
    { id: 'C', mode: 'advisory' },
    { id: 'D', mode: 'blocking' },
  ]
  assert.deepEqual(rulesBlockingFirst(rules).map((rule) => rule.id), ['B', 'D', 'A', 'C'])
})

test('the band names an unavailable verdict with its reason and the warning tone', () => {
  const [segment] = kitBandSegments({ verdict: 'unavailable', reason: 'the kit could not answer' })
  assert.equal(segment?.tone, 'warning')
  assert.match(segment?.text ?? '', /kit unavailable: the kit could not answer/)
})

test('the doctor reports a ready kit with every line ok', () => {
  const lines = kitDoctorLines(READY)
  assert.equal(lines[0], 'kit-bridge doctor')
  assert.match(lines.join('\n'), /ok\s+kit on PATH: 2\.0\.0/)
  assert.match(lines.join('\n'), /verdict: pass — 3 rule\(s\) pass/)
})

test('the doctor names a missing kit and gives the install hint, not a pass', () => {
  const lines = kitDoctorLines({
    ...READY,
    kitVersion: null,
    kitError: 'the kit is not installed or not on PATH',
    verdict: { verdict: 'unavailable', reason: 'kit context failed' },
    fetchStatus: 'unavailable',
    fetchReason: 'the kit is not installed or not on PATH',
  })
  const text = lines.join('\n')
  assert.match(text, /FAIL\s+kit not usable: the kit is not installed/)
  assert.match(text, /FAIL\s+context unavailable/)
  assert.match(text, /verdict: unavailable/)
  assert.doesNotMatch(text, /verdict: pass/)
})

test('the doctor names a missing profile and an unfetched context', () => {
  const text = kitDoctorLines({
    ...READY,
    profilePresent: false,
    fetchStatus: 'idle',
    fetchedAt: null,
    fetchReason: null,
    verdict: { verdict: 'not-required', reason: 'no constitution' },
  }).join('\n')
  assert.match(text, /FAIL\s+\.ai-kit\/project\.yml missing/)
  assert.match(text, /warn\s+no context fetched yet: run \/kit-context/)
})
