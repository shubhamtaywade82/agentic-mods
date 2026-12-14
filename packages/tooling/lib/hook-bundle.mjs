/**
 * The one set of esbuild options every hooks module is built with, shared by the build and by the
 * installed-hooks test so the test exercises exactly what ships.
 *
 * A hooks module installed from the marketplace has no npm resolution, so the only import it may
 * keep is 'claude-code', which the engine provides. The Kit's policy engine is inlined at build
 * time from the exact Kit version packages/core pins: the decision logic still comes only from
 * the Kit's published package, never from a copy kept here.
 */
import { join } from 'node:path'
import { CORE_DIR, CORE_ENTRY, readJson } from './repo.mjs'

/** The Kit packages whose code the hooks use (the policy engine and its contracts). */
export const KIT_PACKAGES = ['@agentic-sdlc-kit/core', '@agentic-sdlc-kit/contracts']

/** Bare imports a hooks module may keep: only the engine's own module. */
export const ALLOWED_BARE = new Set(['claude-code'])

export const HOOK_BUNDLE_OPTIONS = {
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2023',
  jsx: 'transform',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  // The Kit's root barrel also reaches modules that use Node built-ins. They are left
  // unresolved here so tree-shaking can drop them; any that survive into a bundle are refused
  // by the bare-import check, because ALLOWED_BARE does not list them.
  external: [...ALLOWED_BARE, 'node:*'],
  alias: { '@agentic-mods/core': CORE_ENTRY },
  legalComments: 'none',
  metafile: true,
  logLevel: 'silent',
  write: true,
  charset: 'utf8',
}

/**
 * The one exact Kit version packages/core depends on. Throws unless every Kit package is pinned
 * to the same plain x.y.z (no range, tag or protocol).
 */
export function readKitPin() {
  const manifest = readJson(join(CORE_DIR, 'package.json'))
  const deps = manifest.dependencies ?? {}
  const versions = KIT_PACKAGES.map((name) => [name, deps[name]])
  for (const [name, spec] of versions) {
    if (typeof spec !== 'string' || !/^\d+\.\d+\.\d+$/.test(spec)) {
      throw new Error(
        `${name} must be pinned to an exact x.y.z in packages/core/package.json, got ${spec ?? 'nothing'}`,
      )
    }
  }
  const unique = new Set(versions.map(([, spec]) => spec))
  if (unique.size !== 1) {
    throw new Error(
      `Kit packages must share one version, got ${versions.map(([n, s]) => `${n}@${s}`).join(', ')}`,
    )
  }
  return versions[0][1]
}

/**
 * The npm packages the pinned Kit packages themselves depend on at run time (for example zod for
 * the contracts' schemas), read from the installed Kit manifests. The lockfile fixes their
 * versions, so inlining them is as reproducible as inlining the Kit.
 */
export function kitRuntimeDependencies() {
  const names = new Set()
  for (const name of KIT_PACKAGES) {
    const manifest = join(CORE_DIR, 'node_modules', ...name.split('/'), 'package.json')
    for (const dep of Object.keys(readJson(manifest).dependencies ?? {})) {
      if (!KIT_PACKAGES.includes(dep)) names.add(dep)
    }
  }
  return names
}

/**
 * Problems with a build's npm inputs (the files that contribute bytes to the bundle, from
 * shippedInputs): an input from node_modules must be a Kit package resolved at exactly the pinned
 * version, or a run-time dependency the Kit itself declares. Anything else would ship code that
 * neither the pin nor the Kit accounts for.
 */
export function npmInputProblems(inputs, pin, kitDependencies) {
  const problems = []
  for (const input of inputs.filter((path) => path.includes('node_modules/'))) {
    const kit = /@agentic-sdlc-kit\+(core|contracts)@(\d+\.\d+\.\d+)\//.exec(input)
    if (kit !== null) {
      if (kit[2] !== pin) problems.push(`Kit input ${input} is ${kit[2]}, not the pinned ${pin}`)
      continue
    }
    const after = input.slice(input.lastIndexOf('node_modules/') + 'node_modules/'.length)
    const parts = after.split('/')
    const name = parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
    if (!kitDependencies.has(name)) {
      problems.push(
        `npm input ${input} (only the pinned Kit and its own dependencies may be inlined)`,
      )
    }
  }
  return problems
}

/** The input files that contribute bytes to a build's output (tree-shaken modules excluded). */
export function shippedInputs(metafile) {
  const shipped = new Set()
  for (const output of Object.values(metafile.outputs)) {
    for (const [input, detail] of Object.entries(output.inputs)) {
      if (detail.bytesInOutput > 0) shipped.add(input)
    }
  }
  return [...shipped]
}
