// What a mod may start or reach without the operator listing it. A mod of this repository gets the
// commands and hosts it needs and no more, so borrowing its name buys nothing else.

/** An operator file under `.agentic-mods/` whose commands a mod runs. */
export type CommandFile = 'config.json' | 'regression.json' | 'compat.json' | 'tdd.json'

export type Grant = {
  /** The command shapes the mod's source starts. Nothing else of the same program is covered. */
  readonly commands?: readonly string[]
  /** The mod also runs the commands this operator file declares, exactly as declared. */
  readonly commandsIn?: CommandFile
  /** The mod runs `node -e` only with its two vendored approval scripts, whose exact text the tests pin. */
  readonly nodeScripts?: true
  /** The mod also reaches the hosts `observability.json` declares. */
  readonly declaredHosts?: true
}

// A shape is the whole command line, word by word. Git and the Kit both have options and subcommands
// that start any program, so a grant names what is read, never the program alone. In a shape:
//   a|b      either word
//   <word>   one word that is not an option
//   <value>  one word of any kind, as the value of the option before it
//   <alias>  a word starting `alias.`
//   <paths>  every remaining word, after `--`
//   [-C]     any number of `-C <directory>` pairs
const HEAD = 'git rev-parse HEAD'
const STATUS = 'git status --porcelain=v1 -z --untracked-files=all'
const KIT_VERSION = 'kit --version'
const STATE_ROOT = 'kit state-root --json'

export const GRANTS: Readonly<Record<string, Grant>> = {
  'architecture-guard': { commands: ['git ls-files -z'] },
  'contract-compatibility-guard': { commandsIn: 'compat.json' },
  'evidence-gate': {
    commands: [
      HEAD,
      STATUS,
      'git [-C] rev-parse --show-toplevel',
      'git [-C] hash-object -- <paths>',
      // Aliases are read so a gate can follow them.
      'git [-C] config --get <alias>',
      'gh alias list',
      'kit verify --strength --json',
    ],
    commandsIn: 'config.json',
  },
  guardian: { commands: ['git diff --cached'] },
  'kit-bridge': {
    commands: [
      'git diff --name-only HEAD',
      'git ls-files --others --exclude-standard',
      KIT_VERSION,
      'kit context --json',
      'kit context --json --files <word>',
      'kit review <word> verdict --json',
    ],
  },
  'observability-verifier': { declaredHosts: true },
  'regression-orchestrator': { commands: [STATUS], commandsIn: 'regression.json' },
  'release-conductor': {
    commands: [STATUS, 'git describe --tags --abbrev=0', 'git diff --name-only -z <word>'],
  },
  'rfe-explorer': {
    commands: [
      HEAD,
      STATUS,
      KIT_VERSION,
      STATE_ROOT,
      'kit code search|changed_impact --args <value> --project <word>',
      'kit code health --project <word>',
    ],
  },
  // Kit 2.19.1 sdlc-guard: its feature-lock probe, and the two approval scripts it runs with `node -e`.
  // Those scripts are the only `node -e` it starts; the test pins their bytes by SHA-256.
  'sdlc-guard': { commands: ['test -e <paths>'], nodeScripts: true },
  'secret-guard': {
    commands: [
      'git diff',
      'git diff --cached',
      'git log -p --format= --all --not --remotes',
    ],
  },
  'tdd-conductor': {
    commands: [
      KIT_VERSION,
      STATE_ROOT,
      'kit tdd-gate status --json',
      'kit tdd-gate status --json --host-strictness <word>',
    ],
    commandsIn: 'tdd.json',
  },
  'test-impact': { commands: [STATUS, 'git ls-files -z'] },
  verify: { commandsIn: 'config.json' },
  'workflow-conductor': {
    commands: [
      KIT_VERSION,
      'kit next <word> --json',
      'kit feature|fix <word> start|verify|run',
      'kit feature|fix <word> red|green|refactor <word>',
      'kit work route <word> --json',
      'kit work orchestrate <word> --json',
    ],
  },
  'worktree-orchestrator': {
    commands: ['git worktree list --porcelain', 'git [-C] status --porcelain=v1 -z'],
  },
}

const isWord = (word: string): boolean => word !== '' && !word.startsWith('-')

/** Whether the whole of `argv` is this shape. */
function matches(shape: string, argv: readonly string[]): boolean {
  let at = 0
  for (const part of shape.split(' ')) {
    if (part === '[-C]') {
      while (argv[at] === '-C' && isWord(argv[at + 1] ?? '')) at += 2
      continue
    }
    if (part === '<paths>') return at < argv.length
    const word = argv[at++]
    if (word === undefined) return false
    if (part === '<word>') {
      if (!isWord(word)) return false
    } else if (part === '<alias>') {
      if (!word.startsWith('alias.')) return false
    } else if (part !== '<value>' && !part.split('|').includes(word)) return false
  }
  return at === argv.length
}

export function grantOf(mod: string): Grant {
  return Object.hasOwn(GRANTS, mod) ? (GRANTS[mod] ?? {}) : {}
}

/** The engine's own calls and built-in mods. Told by the tier the host sets, never by name alone. */
export function isExemptOrigin(origin: { plugin: string; tier: string }): boolean {
  return origin.tier === 'builtin' || (origin.tier === 'core' && origin.plugin === 'engine')
}

function argvList(values: readonly unknown[]): string[][] {
  return values.filter(
    (value): value is string[] =>
      Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string'),
  )
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** The commands a parsed operator file declares. `config.json` is read by `loadConfig` instead. */
export function declaredCommands(file: CommandFile, parsed: unknown): string[][] {
  if (file === 'config.json') return []
  if (file === 'tdd.json') return argvList([record(parsed)['command']])
  const commands = file === 'compat.json' ? parsed : record(parsed)['commands']
  return argvList(Object.values(record(commands)))
}

/** The hosts of the checks a parsed `observability.json` declares. */
export function declaredHosts(parsed: unknown): string[] {
  if (!Array.isArray(parsed)) return []
  return parsed.flatMap((check) => {
    try {
      return [new URL(String(record(check)['url'])).host]
    } catch {
      return []
    }
  })
}

/**
 * Whether a grant covers this launch. A declared command must match word for word; `tdd-conductor`
 * alone adds one test path, which may not be an option. A `node -e` script is never matched here:
 * `nodeScripts` names the vendored scripts, and the tests pin their exact text.
 */
export function grantCovers(
  grant: Grant,
  argv: readonly string[],
  declared: readonly (readonly string[])[],
): boolean {
  if (grant.commands?.some((shape) => matches(shape, argv))) return true
  const extra = grant.commandsIn === 'tdd.json' ? 1 : 0
  return declared.some(
    (command) =>
      argv.length === command.length + extra &&
      command.every((word, index) => argv[index] === word) &&
      (extra === 0 || !(argv[command.length] ?? '').startsWith('-')),
  )
}
