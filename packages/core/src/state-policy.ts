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

/**
 * The part of `path` below a `.agentic-mods` folder ('' for the folder itself), or null when the
 * path is not in one. `.` and `..` are resolved, and case is ignored as on macOS and Windows.
 */
function insideStateDir(path: string): string | null {
  const segments: string[] = []
  for (const segment of path.replace(/\\/g, '/').toLowerCase().split('/')) {
    if (segment === '..') segments.pop()
    else if (segment !== '' && segment !== '.') segments.push(segment)
  }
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
