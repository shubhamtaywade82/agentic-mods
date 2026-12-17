/**
 * Runs the vendored-plugin tests: the drift check (scripts/vendored-plugins.test.mjs) and the
 * rule-by-rule conformance of the vendored safety policies (scripts/vendored-rules.test.ts).
 * Each file is bundled with esbuild on its own, so a policy module missing from the vendored
 * copy fails that file by name instead of hiding the others. Node's test runner executes them.
 *
 *   node packages/tooling/test-vendored.mjs
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { build } from 'esbuild'
import { ROOT, run } from './lib/repo.mjs'

const TEST_DIR = join(ROOT, 'scripts')
const tests = readdirSync(TEST_DIR)
  .filter((name) => /^vendored-.*\.test\.(mjs|ts)$/.test(name))
  .sort()

const outDir = mkdtempSync(join(tmpdir(), 'vendored-tests-'))
let allOk = true
try {
  for (const name of tests) {
    const outfile = join(outDir, `${basename(name).replace(/\.(mjs|ts)$/, '')}.mjs`)
    try {
      await build({
        entryPoints: [join(TEST_DIR, name)],
        outfile,
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node22',
        logLevel: 'silent',
      })
    } catch (err) {
      process.stdout.write(`${err.message}\n`)
      allOk = run(`vendored tests ${name} (bundle failed)`, { ok: false }) && allOk
      continue
    }
    const result = spawnSync(process.execPath, ['--test', outfile], { cwd: ROOT, encoding: 'utf8' })
    const ok = result.status === 0
    if (!ok) process.stdout.write(`${result.stdout}${result.stderr}`)
    const passing = /^# pass (\d+)$/m.exec(result.stdout ?? '')?.[1] ?? '?'
    const failing = /^# fail (\d+)$/m.exec(result.stdout ?? '')?.[1] ?? '?'
    allOk = run(`vendored tests ${name} (${passing} passing, ${failing} failing)`, { ok }) && allOk
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
process.exitCode = allOk ? 0 : 1
