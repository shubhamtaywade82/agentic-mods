// packages/core/test/diag.doctor.test.ts
//
// SPEC T5.5 — `/nemesis doctor` diagnostics.
// Detects failed/skipped hooks and version mismatches.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runDoctor } from '../src/doctor.js'

test('diag.doctor: all hooks passed and versions matching => ok, no findings', () => {
  const report = runDoctor(
    [{ name: 'lint', status: 'passed' }],
    [{ component: 'kit', observed: '2.4.0', expected: '2.4.0' }],
  )
  assert.equal(report.ok, true)
  assert.deepEqual(report.findings, [])
})

test('diag.doctor: a failed hook is reported as an error', () => {
  const report = runDoctor(
    [{ name: 'lint', status: 'failed', reason: 'exit 1' }],
    [],
  )
  assert.equal(report.ok, false)
  assert.equal(report.findings.length, 1)
  assert.equal(report.findings[0].severity, 'error')
  assert.equal(report.findings[0].code, 'HOOK_FAILED')
})

test('diag.doctor: a skipped hook is reported as a warning', () => {
  const report = runDoctor(
    [{ name: 'lint', status: 'skipped', reason: 'not installed' }],
    [],
  )
  assert.equal(report.ok, false)
  assert.equal(report.findings.length, 1)
  assert.equal(report.findings[0].severity, 'warning')
  assert.equal(report.findings[0].code, 'HOOK_SKIPPED')
})

test('diag.doctor: a version mismatch is reported as an error', () => {
  const report = runDoctor(
    [],
    [{ component: 'kit', observed: '2.3.0', expected: '2.4.0' }],
  )
  assert.equal(report.ok, false)
  assert.equal(report.findings.length, 1)
  assert.equal(report.findings[0].code, 'VERSION_MISMATCH')
  assert.match(report.findings[0].message, /2\.3\.0/)
  assert.match(report.findings[0].message, /2\.4\.0/)
})

test('diag.doctor: findings are accumulated, never silently dropped', () => {
  const report = runDoctor(
    [
      { name: 'lint', status: 'failed', reason: 'x' },
      { name: 'test', status: 'skipped' },
    ],
    [{ component: 'kit', observed: '2.3.0', expected: '2.4.0' }],
  )
  assert.equal(report.ok, false)
  assert.equal(report.findings.length, 3)
})