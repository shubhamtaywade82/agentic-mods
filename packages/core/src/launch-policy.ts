// What a mod may start or reach without the operator listing it. A mod of this repository gets the
// programs and hosts it needs and no more, so borrowing its name buys nothing else.

/** An operator file under `.agentic-mods/` whose commands a mod runs. */
export type CommandFile = 'config.json' | 'regression.json' | 'compat.json' | 'tdd.json'

export type Grant = {
  /** Programs named bare, run with any arguments. */
  readonly programs?: readonly string[]
  /** The mod also runs the commands this operator file declares, exactly as declared. */
  readonly commandsIn?: CommandFile
  /** The mod also reaches the hosts `observability.json` declares. */
  readonly declaredHosts?: true
}

const GIT = ['git'] as const

export const GRANTS: Readonly<Record<string, Grant>> = {
  'architecture-guard': { programs: GIT },
  'contract-compatibility-guard': { commandsIn: 'compat.json' },
  // `gh` reads its aliases.
  'evidence-gate': { programs: ['git', 'gh', 'kit'], commandsIn: 'config.json' },
  guardian: { programs: GIT },
  'kit-bridge': { programs: ['git', 'kit'] },
  'observability-verifier': { declaredHosts: true },
  'regression-orchestrator': { programs: GIT, commandsIn: 'regression.json' },
  'release-conductor': { programs: GIT },
  'rfe-explorer': { programs: ['git', 'kit'] },
  'secret-guard': { programs: GIT },
  'tdd-conductor': { programs: ['kit'], commandsIn: 'tdd.json' },
  'test-impact': { programs: GIT },
  verify: { commandsIn: 'config.json' },
  'workflow-conductor': { programs: ['kit'] },
  'worktree-orchestrator': { programs: GIT },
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
 * alone adds one test path, which may not be an option.
 */
export function grantCovers(
  grant: Grant,
  argv: readonly string[],
  declared: readonly (readonly string[])[],
): boolean {
  if (grant.programs?.includes(argv[0] ?? '')) return true
  const extra = grant.commandsIn === 'tdd.json' ? 1 : 0
  return declared.some(
    (command) =>
      argv.length === command.length + extra &&
      command.every((word, index) => argv[index] === word) &&
      (extra === 0 || !(argv[command.length] ?? '').startsWith('-')),
  )
}
