/**
 * The one set of esbuild options every hooks module is built with, shared by the build and by the
 * installed-hooks test so the test exercises exactly what ships.
 */
import { join } from 'node:path'
import { CORE_DIR, CORE_ENTRY, readJson } from './repo.mjs'

/** The Kit packages whose code the hooks use (the policy engine and its contracts). */
export const KIT_PACKAGES = ['@agentic-sdlc-kit/core', '@agentic-sdlc-kit/contracts']

/** Bare imports a hooks module may keep. */
export const ALLOWED_BARE = new Set(['claude-code', ...KIT_PACKAGES])

export const HOOK_BUNDLE_OPTIONS = {
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2023',
  jsx: 'transform',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  external: [...ALLOWED_BARE],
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
