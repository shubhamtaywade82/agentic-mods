/**
 * Proves every mod works as the marketplace installs it: a plugin folder with no node_modules
 * beside it, loaded by an engine that supplies only 'claude-code'.
 *
 *   1. Kit pin: packages/core depends on @agentic-sdlc-kit/core and /contracts at one exact
 *      version (x.y.z, no range), and that is the version installed. Hooks inline the Kit's own
 *      policy engine at build time, so the pin is what decides which Kit code ships.
 *   1b. Kit entry: the bridge (packages/core/src/kit-policy.ts) takes its runtime value only
 *      from the Kit's lightweight '@agentic-sdlc-kit/core/autonomy' entry, and only types from
 *      anywhere else, so hooks inline the policy engine and its vocabulary, not the Kit root.
 *   2. Installed hooks: each mod is packed exactly as `pnpm package` packs it, unpacked into a
 *      fresh temporary folder outside the repository, and checked: hooks/register.js may import
 *      only 'claude-code' and node: built-ins, and it loads in plain Node with a stand-in engine
 *      module and exports register().
 *   3. Kit decision: a probe bundled with the same options as the hooks, run from a clean
 *      folder, calls the mods' policy bridge (decidePolicy), which delegates to the Kit's
 *      decideOperation. The verdicts must be the Kit's, with no node_modules present.
 *
 *   node packages/tooling/test-installed-hooks.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { CORE_DIR, ROOT, listMods, readJson, run } from './lib/repo.mjs'
import { HOOK_BUNDLE_OPTIONS, KIT_PACKAGES, readKitPin } from './lib/hook-bundle.mjs'

let allOk = true
const work = mkdtempSync(join(tmpdir(), 'installed-hooks-'))

try {
  // 1. Kit pin -----------------------------------------------------------------------------------
  let pin = null
  try {
    pin = readKitPin()
    allOk = run(`Kit pin is exact: ${KIT_PACKAGES.join(', ')} @ ${pin}`, { ok: true }) && allOk
  } catch (error) {
    allOk =
      run(`Kit pin is exact (${error instanceof Error ? error.message : String(error)})`, {
        ok: false,
      }) && allOk
  }
  for (const name of KIT_PACKAGES) {
    const manifest = join(CORE_DIR, 'node_modules', ...name.split('/'), 'package.json')
    const installed = existsSync(manifest) ? readJson(manifest).version : null
    allOk =
      run(`installed ${name} matches the pin`, {
        ok: pin !== null && installed === pin,
        note: `installed ${installed ?? 'none'}, pinned ${pin ?? 'none'}`,
      }) && allOk
  }

  // 1b. Kit entry -----------------------------------------------------------------------------------
  {
    const bridge = readFileSync(join(CORE_DIR, 'src', 'kit-policy.ts'), 'utf8')
    const kitImports = [
      ...bridge.matchAll(/^import\s+(type\s+)?\{[^}]*\}\s+from\s+'(@agentic-sdlc-kit\/[^']+)'/gm),
    ]
    const valueSources = kitImports.filter((m) => !m[1]).map((m) => m[2])
    allOk =
      run('Kit policy bridge imports values only from @agentic-sdlc-kit/core/autonomy', {
        ok:
          valueSources.length > 0 &&
          valueSources.every((source) => source === '@agentic-sdlc-kit/core/autonomy'),
        note: `value imports: ${valueSources.join(', ') || 'none'}`,
      }) && allOk
  }

  // 2. Installed hooks ---------------------------------------------------------------------------
  const packed = spawnSync(
    process.execPath,
    [join(ROOT, 'packages', 'tooling', 'package-mods.mjs')],
    {
      cwd: ROOT,
      encoding: 'utf8',
    },
  )
  if (packed.status !== 0) process.stdout.write(`${packed.stdout}${packed.stderr}`)
  allOk = run('pack every mod as the marketplace ships it', { ok: packed.status === 0 }) && allOk

  for (const mod of listMods()) {
    const archive = join(ROOT, 'dist', `${mod.name}.tgz`)
    const home = join(work, 'install', mod.name)
    mkdirSync(home, { recursive: true })
    const unpacked = spawnSync('tar', ['-xzf', archive, '-C', home], { encoding: 'utf8' })
    const hooks = join(home, mod.name, 'hooks', 'register.js')
    if (unpacked.status !== 0 || !existsSync(hooks)) {
      allOk =
        run(`installed mods/${mod.name} (cannot unpack hooks/register.js)`, { ok: false }) && allOk
      continue
    }
    const source = readFileSync(hooks, 'utf8')
    const bare = bareImports(source).filter((spec) => spec !== 'claude-code')
    stubEngine(home, engineImports(source))
    const loaded = bare.length === 0 ? loadHooks(hooks) : { ok: false, detail: '' }
    const problems = [
      ...bare.map((spec) => `bare import ${spec} has no resolution in an installed plugin`),
      ...(loaded.ok || bare.length > 0 ? [] : [`does not load: ${loaded.detail}`]),
    ]
    if (problems.length > 0) process.stdout.write(`  ${problems.join('\n  ')}\n`)
    allOk =
      run(`installed mods/${mod.name} loads without node_modules`, { ok: problems.length === 0 }) &&
      allOk
  }

  // 3. Kit decision from a clean folder ----------------------------------------------------------
  const probeDir = join(work, 'kit-decision')
  mkdirSync(probeDir, { recursive: true })
  const probeEntry = join(probeDir, 'probe.ts')
  writeFileSync(
    probeEntry,
    [
      "import { decidePolicy } from '@agentic-mods/core'",
      'const ctx = { strictness: "enforced", ceiling: "R3" }',
      'process.stdout.write(JSON.stringify({',
      '  read: decidePolicy({ kind: "read" }, ctx),',
      '  forcePush: decidePolicy({ kind: "push", forcePushToProtectedBranch: true, evidenceFresh: true }, ctx),',
      '  staleRelease: decidePolicy({ kind: "release", evidenceFresh: false }, ctx),',
      '}))',
      '',
    ].join('\n'),
  )
  const probeOut = join(probeDir, 'probe.js')
  let decided = null
  try {
    const result = await build({
      ...HOOK_BUNDLE_OPTIONS,
      entryPoints: [probeEntry],
      outfile: probeOut,
    })
    const external = Object.values(result.metafile.outputs).flatMap((output) =>
      output.imports.filter((item) => item.external).map((item) => item.path),
    )
    if (external.length > 0)
      process.stdout.write(`  probe keeps external imports: ${external.join(', ')}\n`)
    const ran = spawnSync(process.execPath, [probeOut], { cwd: probeDir, encoding: 'utf8' })
    if (ran.status !== 0) process.stdout.write(`  ${ran.stderr.slice(0, 600)}\n`)
    else if (external.length === 0) decided = JSON.parse(ran.stdout)
  } catch (error) {
    process.stdout.write(`  ${error instanceof Error ? error.message : String(error)}\n`)
  }
  const verdict = (decision, expected, rules) =>
    decision?.verdict === expected && JSON.stringify(decision?.ruleIds) === JSON.stringify(rules)
  const expectations = [
    ['read -> ALLOW', verdict(decided?.read, 'ALLOW', [])],
    [
      'force push to a protected branch -> DENY POL-01',
      verdict(decided?.forcePush, 'DENY', ['POL-01']),
    ],
    [
      'release on stale evidence -> DENY POL-06',
      verdict(decided?.staleRelease, 'DENY', ['POL-06']),
    ],
  ]
  for (const [label, ok] of expectations) {
    allOk = run(`Kit decision from a clean folder: ${label}`, { ok }) && allOk
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

process.exit(allOk ? 0 : 1)

/** Every module specifier the bundle imports that is not relative and not a node: built-in. */
function bareImports(source) {
  const specs = new Set()
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specs.add(match[1])
  }
  return [...specs].filter(
    (spec) => !spec.startsWith('.') && !spec.startsWith('/') && !spec.startsWith('node:'),
  )
}

/** The names a bundle imports from 'claude-code', so the stand-in engine can export them. */
function engineImports(source) {
  const names = new Set()
  for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']claude-code["']/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0]
      if (name) names.add(name)
    }
  }
  return [...names]
}

/** A stand-in for the engine's 'claude-code' module: each imported name is an inert function. */
function stubEngine(home, names) {
  const dir = join(home, 'node_modules', 'claude-code')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'claude-code', type: 'module', main: 'index.js' }),
  )
  writeFileSync(
    join(dir, 'index.js'),
    names.map((name) => `export function ${name}() { return undefined }`).join('\n') + '\n',
  )
}

/** Imports the installed hooks module in a separate Node process and checks register(). */
function loadHooks(file) {
  const probe = `const m = await import(${JSON.stringify(`file://${file}`)}); if (typeof m.register !== 'function') { console.error('no register() export'); process.exit(2) }`
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    encoding: 'utf8',
    timeout: 30_000,
  })
  return {
    ok: result.status === 0,
    detail:
      (result.stderr ?? '').split('\n').find((line) => line.includes('Error')) ??
      result.stderr?.slice(0, 300),
  }
}
