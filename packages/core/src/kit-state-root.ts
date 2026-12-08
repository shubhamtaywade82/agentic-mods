// Where the Kit keeps its machinery state, as `kit state-root --json` reports it. Pure: the mod runs the process and
// passes its exit code and stdout here. Parsing is strict. An answer outside the documented shape is refused with a
// reason, so the pane falls back to the repository-local path and says so, rather than reading a guessed path.

import type { ParseResult } from './kit-bridge'

export type KitStateSource = 'env' | 'global-config' | 'default'

export type KitStateRoot = {
  readonly projectRoot: string
  readonly stateRoot: string
  readonly projectId: string
  readonly source: KitStateSource
}

export function kitStateRootArgv(): string[] {
  return ['kit', 'state-root', '--json']
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** Absolute on POSIX, or with a Windows drive letter. */
function isAbsolutePath(value: string): boolean {
  return /^(\/|[A-Za-z]:[\\/])/.test(value)
}

function isSource(value: unknown): value is KitStateSource {
  return value === 'env' || value === 'global-config' || value === 'default'
}

export function parseKitStateRoot(exitCode: number, stdout: string): ParseResult<KitStateRoot> {
  if (exitCode !== 0) return { ok: false, error: `kit state-root exited ${exitCode}` }
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return { ok: false, error: 'kit state-root did not print JSON' }
  }
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'kit state-root answer is not an object' }
  }
  const { projectRoot, stateRoot, projectId, source } = raw as Record<string, unknown>
  if (!isText(projectRoot) || !isText(stateRoot) || !isText(projectId)) {
    return { ok: false, error: 'kit state-root answer lacks projectRoot, stateRoot or projectId' }
  }
  if (!isAbsolutePath(projectRoot) || !isAbsolutePath(stateRoot)) {
    return { ok: false, error: 'kit state-root reported a relative path' }
  }
  if (!isSource(source)) return { ok: false, error: 'kit state-root reported an unknown source' }
  return { ok: true, value: { projectRoot, stateRoot, projectId, source } }
}

/**
 * The runs directory the pane reads. Inside the repository it is relative, which is the path the pane has always
 * read, so the default layout is unchanged. Outside the repository it stays absolute.
 */
export function runsDirFor(answer: KitStateRoot): string {
  const root = answer.projectRoot.replace(/\/+$/, '')
  const state = answer.stateRoot.replace(/\/+$/, '')
  if (state === root) return 'runs'
  if (state.startsWith(`${root}/`)) return `${state.slice(root.length + 1)}/runs`
  return `${state}/runs`
}
