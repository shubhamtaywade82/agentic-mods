/**
 * End to end, producer and consumer: what kit-bridge publishes is what pr-readiness reads.
 *
 * kit-bridge asks the Kit for the context of the changed files and publishes the constitution
 * verdict. pr-readiness adds it to its verdict when the constitution is required, and a required
 * constitution the Kit cannot be asked about never reads as a pass.
 *
 *   node packages/tooling/test-kit-bridge-hook.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CORE_ENTRY, ROOT, run } from './lib/repo.mjs'

// Both mods address an atom by plugin and key, which is how one reads what the other wrote.
const HOST_STAND_IN = `
export function atom(ref, initial) { return { id: ref.plugin + '.' + ref.key, initial } }
export async function read($, a) { return $.atoms.has(a.id) ? $.atoms.get(a.id) : a.initial }
export async function update($, a, fn) { $.atoms.set(a.id, fn(await read($, a))) }
`

const context = (gate) =>
  JSON.stringify({
    schemaVersion: 1,
    project: { name: 'demo', stacks: [] },
    constitution: { present: true, required: true, ruleCount: 0, gate },
    files: ['a.ts'],
    rules: [],
    patterns: [],
    decisions: [],
    verification: null,
    notes: [],
  })

function engine(atoms, kit) {
  return {
    atoms,
    fs: {
      read: async (path) => {
        if (path.endsWith('project.yml')) return 'constitution:\n  required: true\n'
        throw new Error('ENOENT')
      },
    },
    clock: { now: async () => 1_700_000_000_000 },
    process: {
      run: async (argv) =>
        argv[0] === 'git'
          ? { exitCode: 0, stdout: 'a.ts\n', stderr: '' }
          : { stderr: '', ...kit(argv) },
    },
    command: { register: async () => undefined },
    ui: { status: () => undefined, open: async () => undefined, toast: () => undefined },
  }
}

function mount(register) {
  const handlers = []
  const on = (event, filterOrHandler, maybeHandler) => {
    const bare = typeof filterOrHandler === 'function'
    handlers.push({
      event,
      filter: bare ? {} : filterOrHandler,
      handler: bare ? filterOrHandler : maybeHandler,
    })
    const chain = { catch: () => chain }
    return chain
  }
  register(on)
  return (event, $, e) =>
    handlers
      .find((h) => h.event === event && Object.entries(h.filter).every(([k, v]) => e[k] === v))
      .handler($, e, async () => ({}))
}

const dir = mkdtempSync(join(tmpdir(), 'kit-bridge-hook-'))
let failures = 0
const expect = (label, ok, detail = '') => {
  if (!ok) failures++
  run(`${label}${ok || detail === '' ? '' : `: ${detail}`}`, { ok })
}

try {
  const hostFile = join(dir, 'claude-code.mjs')
  writeFileSync(hostFile, HOST_STAND_IN)
  const load = async (mod) => {
    const outfile = join(dir, `${mod}.mjs`)
    await build({
      entryPoints: [join(ROOT, 'mods', mod, 'src', 'register.tsx')],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      jsx: 'transform',
      jsxFactory: 'h',
      jsxFragment: 'Fragment',
      alias: { '@agentic-mods/core': CORE_ENTRY, 'claude-code': hostFile },
      logLevel: 'silent',
    })
    return mount((await import(pathToFileURL(outfile).href)).register)
  }
  const bridge = await load('kit-bridge')
  const readiness = await load('pr-readiness')

  for (const [label, kit, line] of [
    [
      'a passing constitution reads as PASS',
      () => ({ exitCode: 0, stdout: context('passed') }),
      /Constitution\s+PASS/,
    ],
    [
      'a failing constitution reads as FAIL',
      () => ({ exitCode: 0, stdout: context('failed') }),
      /Constitution\s+FAIL/,
    ],
    [
      'a required constitution with no Kit is UNKNOWN, never a pass',
      () => ({ exitCode: 127, stdout: '' }),
      /Constitution\s+UNKNOWN/,
    ],
  ]) {
    const atoms = new Map()
    const $ = engine(atoms, kit)
    await bridge('session.start', $, {})
    const { text } = await readiness('command.run', $, { command: 'pr-ready', args: '' })
    expect(`kit-bridge to pr-readiness: ${label}`, line.test(text), text)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exit(failures === 0 ? 0 : 1)
