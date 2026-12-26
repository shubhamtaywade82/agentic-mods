// Who may write under `.agentic-mods/`. The files there decide what mods run and what they enforce,
// so a mod that can write them can allowlist itself. The engine does not restrict `$.fs.write`.

import { isTrustedMod } from './native'
import { STATE_DIR } from './paths'

/** Declared by the operator. No mod writes them, whatever its name. */
const OPERATOR_FILES = new Set([
  'budgets.json',
  'compat.json',
  'config.json',
  'observability.json',
  'regression.json',
  'release.json',
  'tdd.json',
])

/** `path` as segments, with `.` and `..` resolved and case ignored as on macOS and Windows. */
function segmentsOf(path: string): string[] {
  const segments: string[] = []
  for (const segment of path.replace(/\\/g, '/').toLowerCase().split('/')) {
    if (segment === '..') segments.pop()
    else if (segment !== '' && segment !== '.') segments.push(segment)
  }
  return segments
}

const SETTINGS_FILES = new Set(['settings.json', 'settings.local.json'])

/**
 * Why `origin` may not write `path`, a Claude Code settings file, or null. The person's settings
 * hold what the firewall allows, and a settings file can add hooks that run programs.
 */
export function settingsWriteDenial(
  origin: string,
  path: string,
  configDir: string | undefined,
): string | null {
  if (origin === 'engine') return null
  const segments = segmentsOf(path)
  const name = segments.at(-1) ?? ''
  if (!SETTINGS_FILES.has(name)) return null
  const inClaudeFolder = segments.at(-2) === '.claude'
  const inConfigDir =
    configDir !== undefined &&
    configDir !== '' &&
    segments.join('/') === [...segmentsOf(configDir), name].join('/')
  return inClaudeFolder || inConfigDir
    ? `${origin} may not write ${name}: it is a Claude Code settings file. Edit it yourself.`
    : null
}

/**
 * Why `origin` may not write `path`, a file git takes programs from: anything in a `.git` folder
 * (or the `.git` file that points to one) and the person's global git config. A written
 * `core.fsmonitor` or hook would run on the next git command of a mod that may run git.
 */
export function gitWriteDenial(origin: string, path: string): string | null {
  if (origin === 'engine') return null
  const segments = segmentsOf(path)
  const global =
    segments.at(-1) === '.gitconfig' || segments.slice(-3).join('/') === '.config/git/config'
  return global || segments.includes('.git')
    ? `${origin} may not write ${path}: git runs programs its own files name. Edit it yourself.`
    : null
}

/**
 * The part of `path` below a `.agentic-mods` folder ('' for the folder itself), or null when the
 * path is not in one. `.` and `..` are resolved, and case is ignored as on macOS and Windows.
 */
function insideStateDir(path: string): string | null {
  const segments = segmentsOf(path)
  const at = segments.lastIndexOf(STATE_DIR)
  return at === -1 ? null : segments.slice(at + 1).join('/')
}

/** Why `origin` may not write `path`, or null. It holds in every firewall mode. */
export function stateWriteDenial(origin: string, path: string): string | null {
  if (origin === 'engine') return null
  const file = insideStateDir(path)
  if (file === null) return null
  if (OPERATOR_FILES.has(file)) {
    return `${origin} may not write ${STATE_DIR}/${file}: it configures the mods. Edit it yourself.`
  }
  return isTrustedMod(origin)
    ? null
    : `${origin} may not write under ${STATE_DIR}/, which holds other mods' state.`
}
