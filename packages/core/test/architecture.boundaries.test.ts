import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(process.cwd(), 'packages', 'core', 'src')

test('CD-02: local evidence engine is deleted (ENF-05)', () => {
  assert.equal(existsSync(join(SRC, 'evidence.ts')), false)
  assert.equal(existsSync(join(SRC, 'strength-verdict.ts')), false)
  assert.equal(existsSync(join(SRC, 'workflow.ts')), false)
})

test('CD-02: verdict rollup delegates to the Kit', async () => {
  const { worstVerdict } = await import('../src/policy')
  assert.equal(worstVerdict(['PASS', 'FAIL']), 'FAIL')
  assert.equal(worstVerdict([]), 'UNKNOWN')
})
