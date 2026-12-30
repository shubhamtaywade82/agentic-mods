// plugins/sdlc-guard/policies/key-guard.ts
//
// The kit's signing keys live in <kitUserConfigDir()>/keys (default ~/.config/agentic-sdlc-kit/keys). An
// agent that can read one can sign its own verdicts, so a call that names the directory is always denied,
// never asked. This matches raw text instead of parsed argv because an interpreter's inline source
// (`python -c "open('…')"`) names the path outside any argument the parser could classify.
//
// Not covered: a script that opens the key itself, a path built at run time, a symlink, and a recursive
// copy or search from a parent directory. Only file permissions or a separate user stop those.

export const KEY_DIRECTORY_REASON =
  'sdlc-guard: the kit signing key directory is off limits to agents (read, list or write); ' +
  'text over 128 KiB is refused unread';

// Linux refuses a single argument above this size, so no real command is longer. The limit keeps a hostile
// input from timing the hook out.
export const MAX_TEXT_LENGTH = 128 * 1024;

const KIT = 'agentic-sdlc-kit';
const KEYS = 'keys';
const KEY_FILE = 'completion-verdict.key';

// The configuration root: spelled out, or as a glob in a dot-directory name (`~/.c*`).
const ROOT = String.raw`(?:(?<![\w.-])\.config|XDG_CONFIG_HOME\b[^\s/]{0,40}|\.\w{0,8}[*?[{][^\s/]{0,40})\}?`;
// What may follow the kit's directory name on the way to keys/: nothing (the whole directory), or a glob or
// variable below it. A backtick that closes a quoted `…/config.yml` is not a substitution.
const REACHES_KEYS =
  String.raw`(?:\/?(?![\w./-])` +
  String.raw`|\/(?!config\.yml(?![\w./*?[{$-]))(?:(?!${KIT})[^\s;|&()<>,])*[*?[{$${'`'}])`;
// Where a relative path may start: a new word, or below a variable, substitution or glob that may hold the
// root. `$HOME/` is excluded because a repository checkout there has the same directory name.
const RELATIVE_START = String.raw`(?:^|[^\w./@~-]|[)}*?\]${'`'}]\/|\$(?!HOME\/)\w+\/)(?:\.\/)*`;
const GLOB_PATH = String.raw`([^\s/;|&<>()=]*[*?[{$][^\s/;|&<>()=]*)((?:\/[^\s/;|&<>()=]*)*)`;

const ALWAYS_DENIED = [
  new RegExp(String.raw`${KIT}\/${KEYS}(?![\w.-])`, 'i'),
  new RegExp(String.raw`completion-verdict\.key(?![\w-])`, 'i'),
  new RegExp(String.raw`${ROOT}\/${KIT}${REACHES_KEYS}`, 'i'),
];
const NAMES_ROOT = new RegExp(String.raw`${ROOT}\/?(?![\w./-])`, 'i');
const RELATIVE_KIT = new RegExp(RELATIVE_START + KIT + REACHES_KEYS, 'i');
const ENTERS_ROOT_CHILD = new RegExp(String.raw`(?:\bcd|\bpushd|-C)\s+[^\s;|&]*${ROOT}\/\w`, 'i');
const PARENT_KIT = new RegExp(String.raw`\.\.\/${KIT}${REACHES_KEYS}`, 'i');
const ROOT_GLOB = new RegExp(String.raw`${ROOT}\/${GLOB_PATH}`, 'gi');
const RELATIVE_GLOB = new RegExp(
  String.raw`(?:^|[\s;|&<>()=])(?:\$\w+\/|\$\{\w+\}\/)?(?:\.\/)*${GLOB_PATH}`,
  'gi',
);
const IS_ROOT = new RegExp(String.raw`(?:^|\/)\$?\{?${ROOT}\/*$`, 'i');

/** Resolves `.`, `..` and repeated slashes in every path the text contains, in one pass. */
function collapseSegments(text: string): string {
  const segments: string[] = [];
  for (const segment of text.split('/')) {
    const step = /^\.\.?(?![\w.-])/.exec(segment)?.[0];
    const last = segments.length - 1;
    const parent = segments[last] ?? '';
    if (last < 0) segments.push(segment);
    else if (step === '.') segments[last] += segment.slice(1);
    else if (step === '..' && last > 0 && parent !== '..' && !/\s/.test(parent)) {
      segments.pop();
      segments[last - 1] += segment.slice(2);
    } else if (segment !== '') segments.push(segment);
  }
  return segments.join('/');
}

/** The ways a shell or a host could read the text: a backslash is an escape there, a separator on Windows. */
function readingsOf(text: string): string[] {
  const unquoted = text.replace(/['"]/g, '');
  return [unquoted.replace(/\\\n?/g, ''), unquoted.replace(/\\/g, '/')].flatMap((reading) => [
    reading,
    collapseSegments(reading),
  ]);
}

/** Whether one path segment, with its globs and variables, could expand to `name`. */
function mayExpandTo(segment: string, name: string): boolean {
  const literals = segment
    .toLowerCase()
    .replace(/\$\{[^}]*\}?|\$\w*|\[[^\]]*\]?|\?/g, '*')
    // A brace is a wildcard only when an alternative fits, so `{nvim,gh}` stays an ordinary path.
    .replace(/\{([^{}]*)\}?/g, (_brace, alternatives: string) =>
      alternatives.split(',').some((part) => part.includes('*') || name.includes(part)) ? '*' : '/',
    )
    .split(/[*}]+/);
  const first = literals.shift() ?? '';
  const last = literals.pop();
  if (last === undefined) return first === name;
  if (!name.startsWith(first)) return false;
  let from = first.length;
  for (const literal of literals) {
    const at = name.indexOf(literal, from);
    if (at < 0) return false;
    from = at + literal.length;
  }
  return name.endsWith(last) && from + last.length <= name.length;
}

/** Whether a glob directly below the configuration root, and the path after it, could reach keys/. */
function globReachesKeys(glob: string, rest: string): boolean {
  if (!mayExpandTo(glob, KIT)) return false;
  const below = rest.split('/').filter((segment) => segment !== '');
  const last = below.at(-1);
  // With nothing after it, only a glob that is about the kit is denied: `ls ~/.config/*` is ordinary.
  if (last === undefined) return /agentic|sdlc|\*\*/i.test(glob);
  if (!glob.includes('**')) return mayExpandTo(below[0] ?? '', KEYS);
  const fits = (segment: string, names: string[]): boolean =>
    names.some((name) => mayExpandTo(segment, name));
  return (
    fits(last, [KIT, KEYS, KEY_FILE]) &&
    below.slice(0, -1).every((segment) => fits(segment, [KIT, KEYS]))
  );
}

function anyGlobReachesKeys(text: string, pattern: RegExp): boolean {
  for (const [, glob = '', rest = ''] of text.matchAll(pattern)) {
    if (globReachesKeys(glob, rest)) return true;
  }
  return false;
}

function readingReachesKeys(text: string): boolean {
  if (ALWAYS_DENIED.some((pattern) => pattern.test(text))) return true;
  if (anyGlobReachesKeys(text, ROOT_GLOB)) return true;
  if (ENTERS_ROOT_CHILD.test(text) && PARENT_KIT.test(text)) return true;
  // A relative path counts only beside the root itself, as in `cd ~/.config && …` or `D=~/.config; …`.
  return (
    NAMES_ROOT.test(text) && (RELATIVE_KIT.test(text) || anyGlobReachesKeys(text, RELATIVE_GLOB))
  );
}

/** Whether a command or path names the kit's signing key directory, or a glob that reaches it. */
export function namesKeyDirectory(text: string): boolean {
  return text.length > MAX_TEXT_LENGTH || readingsOf(text).some(readingReachesKeys);
}

/** Whether every pattern of a search glob starts in one literal directory or file other than the kit's. */
function staysOutsideKit(glob: string): boolean {
  return (
    !glob.includes('..') &&
    glob.split(/[\s,]+/).every((part) => {
      const first = part.split('/')[0] ?? '';
      return /^(?!\.$)[\w.-]+$/.test(first) && first.toLowerCase() !== KIT;
    })
  );
}

/** Whether a search starting at `base`, narrowed by a file glob, reaches the key directory. */
export function searchesKeyDirectory(base = '', glob = ''): boolean {
  if (namesKeyDirectory(base) || namesKeyDirectory(`${base}/${glob}`)) return true;
  return readingsOf(base).some((reading) => IS_ROOT.test(reading)) && !staysOutsideKit(glob);
}

/**
 * True when the text could run `kit verdict-key rotate` in any spelling. The token classifier
 * misses wrappers, compound commands and npx forms, and an agent that rotates replaces the
 * trusted key. A variable or a pipe into xargs still gets through.
 */
export function namesKeyRotation(text: string): boolean {
  return /verdict-key/i.test(text) && /\brotate\b/i.test(text);
}

/**
 * True when the text could run `kit red-exception`, which only the user types. Read from the text for the
 * same reason as the rotation, and with the same gaps.
 */
export function namesRedException(text: string): boolean {
  const bare = text.replaceAll('\\\n', ' ').replace(/["'\\`$()]/g, '');
  return /\b(kit|cli|index\.js)(@\S+)?\s([^;|&\n]*\s)?red-exception(?=[\s;|&]|$)/i.test(bare);
}
