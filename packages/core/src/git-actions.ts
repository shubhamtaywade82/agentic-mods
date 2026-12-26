// The gated git actions a Bash line performs: commit, push and pull request creation, however the
// line spells them. What could be one of them and cannot be read is reported, so a gate can refuse.

import type { GitAction } from './classify'
import { gitInvocation, readShell } from './shell-commands'

/** Git's own commands. An alias cannot replace one, so only other names are looked up. */
const GIT_BUILTINS = /* @__PURE__ */ new Set(
  /* @__PURE__ */ (
    'add am annotate apply archive backfill bisect blame branch bugreport bundle cat-file ' +
    'check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry ' +
    'cherry-pick citool clean clone column commit commit-graph commit-tree config count-objects ' +
    'credential daemon describe diagnose diff diff-files diff-index diff-tree difftool ' +
    'fast-export fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref ' +
    'for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help hook ' +
    'http-push index-pack init instaweb interpret-trailers log ls-files ls-remote ls-tree ' +
    'mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree ' +
    'mergetool mktag mktree multi-pack-index mv name-rev notes pack-objects pack-redundant ' +
    'pack-refs patch-id prune prune-packed pull push range-diff read-tree rebase reflog refs ' +
    'remote repack replace replay request-pull rerere reset restore rev-list rev-parse revert ' +
    'rm send-email send-pack shortlog show show-branch show-index show-ref sparse-checkout ' +
    'stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects ' +
    'update-index update-ref update-server-info var verify-commit verify-pack verify-tag ' +
    'version whatchanged worktree write-tree'
  ).split(' '),
)

const GH_BUILTINS = /* @__PURE__ */ new Set(
  /* @__PURE__ */ (
    'alias api at attestation auth browse cache codespace completion config cs extension gist ' +
    'gpg-key help issue label org pr project release repo rs ruleset run search secret ssh-key ' +
    'status variable version workflow'
  ).split(' '),
)

/** A line naming one of these is refused when part of what it runs cannot be read. */
const GATED_WORD = /(^|[^\w-])(push|commit|send-pack|pr\s+(create|new))(?![\w-])/

/** Code that can start another program. */
const RUNS_PROGRAMS = /subprocess|child_process|system|exec|spawn|popen|`/

/** Whether code handed to an interpreter may run a gated action. Its strings cannot be followed. */
function codeMayAct(code: string, line: string): boolean {
  if (/^\s*\$(\{?\w+\}?|\()/.test(code)) return GATED_WORD.test(line)
  if (/\bgh\b/.test(code) && /\bpr\b/.test(code) && /\b(create|new)\b/.test(code)) return true
  return GATED_WORD.test(line) && (RUNS_PROGRAMS.test(code) || /\b(git|gh)\b/.test(code))
}

// Settings the line itself hands git or gh. Each can define an alias the configured lookup never sees.
const SETTING_VARIABLES =
  /(^|[\s;&|()'"])(HOME|XDG_CONFIG_HOME|GIT_CONFIG[A-Z0-9_]*|GIT_DIR|GIT_COMMON_DIR|GIT_EXEC_PATH|GH_CONFIG_DIR)\+?=/
const SETTING_FILES = /gitconfig|git\/config|include(If)?\.[^\s]*path|gh\/config\.yml/i
const SETTING_OPTIONS = /^--(config-env|git-dir|exec-path)(=|$)/

/** Whether a `git` call's own options change the settings it runs under, its inline alias aside. */
function carriesSettings(globals: readonly string[]): boolean {
  return globals.some(
    (word, index) =>
      SETTING_OPTIONS.test(word) ||
      (word === '-c' && !(globals[index + 1] ?? '').startsWith('alias.')),
  )
}

const MAX_ALIAS_DEPTH = 4
const EXPANDS = /[$`{]/

/** The words of a `gh` call that are not its repository option. */
function ghWords(args: readonly string[]): string[] {
  const words: string[] = []
  for (let index = 0; index < args.length; index++) {
    const word = args[index] ?? ''
    if (word === '-R' || word === '--repo') index++
    else if (!word.startsWith('-')) words.push(word)
  }
  return words
}

const API_VALUE_OPTIONS = new Set([
  '-X',
  '--method',
  '-H',
  '--header',
  '-f',
  '--raw-field',
  '-F',
  '--field',
  '--input',
  '-q',
  '--jq',
  '-t',
  '--template',
  '--hostname',
  '--cache',
  '-p',
  '--preview',
  '-R',
  '--repo',
])

type Judged = { action: GitAction | null; unreadable: string | null }

const NOTHING: Judged = { action: null, unreadable: null }
const does = (action: GitAction): Judged => ({ action, unreadable: null })

/** What a `gh api` call writes, when it is a commit, a push or a pull request. */
function apiCall(args: readonly string[]): Judged {
  let endpoint = ''
  let method = ''
  let input = false
  const fields: string[] = []
  for (let index = 0; index < args.length; index++) {
    const word = args[index] ?? ''
    if (!word.startsWith('-')) {
      endpoint ||= word
      continue
    }
    const attached = /^(--[\w-]+)=([\s\S]*)$/.exec(word) ?? /^(-[XfFHqtp])=?([\s\S]+)$/.exec(word)
    const option = attached?.[1] ?? word
    if (!API_VALUE_OPTIONS.has(option)) continue
    const value = attached?.[2] ?? args[++index] ?? ''
    if (option === '-X' || option === '--method') method = value.toUpperCase()
    else if (option === '--input') input = true
    else if (['-f', '--raw-field', '-F', '--field'].includes(option)) fields.push(value)
  }
  if (endpoint === 'graphql') return graphqlCall(fields, input)
  method ||= input || fields.length > 0 ? 'POST' : 'GET'
  if (method === 'GET' || method === 'HEAD') return NOTHING
  if (endpoint.startsWith('$')) {
    return { action: null, unreadable: 'the gh api endpoint is held in a variable' }
  }
  const path = endpoint
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/^\//, '')
    .replace(/\?.*$/, '')
  if (/^repos\/.+\/pulls$/.test(path)) return method === 'POST' ? does('pr-create') : NOTHING
  if (/\/git\/commits$/.test(path)) return does('commit')
  return /\/git\/refs(\/|$)|\/contents\/|\/merges$/.test(path) ? does('push') : NOTHING
}

function graphqlCall(fields: readonly string[], input: boolean): Judged {
  const query = fields.find((field) => field.startsWith('query='))?.slice('query='.length)
  if (input || query?.startsWith('@') || query?.startsWith('$')) {
    return { action: null, unreadable: 'the GraphQL query is not written in the line' }
  }
  if (query === undefined) return NOTHING
  if (/\bcreatePullRequest\b/.test(query)) return does('pr-create')
  return /\b(createCommitOnBranch|createRef|updateRefs?|mergeBranch)\b/.test(query)
    ? does('push')
    : NOTHING
}

function judgeGh(argv: readonly string[]): Judged {
  const [command, subcommand] = ghWords(argv.slice(1))
  if (command === 'api') return apiCall(argv.slice(argv.indexOf('api') + 1))
  if (command === 'pr' && (subcommand === 'create' || subcommand === 'new')) {
    return does('pr-create')
  }
  const pushes = command === 'repo' && subcommand === 'create' && argv.includes('--push')
  return pushes ? does('push') : NOTHING
}

function judge(argv: readonly string[]): Judged {
  if (argv[0] === 'gh') return judgeGh(argv)
  if (argv[0] !== 'git') return NOTHING
  const { globals, subcommand } = gitInvocation(argv)
  if (subcommand === 'commit') return does('commit')
  if (subcommand === 'push' || subcommand === 'send-pack' || subcommand === 'http-push') {
    return does('push')
  }
  const rest = argv.slice(globals.length + 2)
  const subtreePush = subcommand === 'subtree' && rest.find((w) => !w.startsWith('-')) === 'push'
  return subtreePush ? does('push') : NOTHING
}

/** The git or gh action a simple command performs, if it is one of the gated actions. */
export function gitActionOf(argv: readonly string[]): GitAction | null {
  return judge(argv).action
}

export type AliasTool = 'git' | 'gh'

type AliasUse = {
  tool: AliasTool
  name: string
  args: readonly string[]
  directories: readonly string[]
  /** The value given on the line itself with `git -c alias.<name>=`. */
  inline: string | null
  /** The call's own options change the settings the alias is read from. */
  settings: boolean
}

export type GitActions = {
  readonly actions: GitAction[]
  /** Why something that could be a gated action cannot be read. A gate refuses these. */
  readonly unreadable: string[]
  /** An action is reached through another command or an alias, not written as itself. */
  readonly indirect: boolean
}

type Found = GitActions & { aliases: AliasUse[]; defines: ReadonlySet<AliasTool> }

function aliasUse(argv: readonly string[]): AliasUse | null {
  if (argv[0] === 'git') {
    const { globals, directories, subcommand } = gitInvocation(argv)
    if (subcommand === undefined || GIT_BUILTINS.has(subcommand) || EXPANDS.test(subcommand)) {
      return null
    }
    const prefix = `alias.${subcommand}=`
    const inline = globals.find((word) => word.startsWith(prefix))?.slice(prefix.length) ?? null
    const args = argv.slice(globals.length + 2)
    const settings = carriesSettings(globals)
    return { tool: 'git', name: subcommand, args, directories, inline, settings }
  }
  if (argv[0] !== 'gh') return null
  const [name] = ghWords(argv.slice(1))
  if (name === undefined || GH_BUILTINS.has(name) || EXPANDS.test(name)) return null
  const args = argv.slice(argv.indexOf(name) + 1)
  return { tool: 'gh', name, args, directories: [], inline: null, settings: false }
}

function definesAlias(argv: readonly string[]): AliasTool | null {
  if (argv[0] === 'git') {
    const writes = gitInvocation(argv).subcommand === 'config'
    return writes && argv.some((word) => word.startsWith('alias.')) ? 'git' : null
  }
  const [command, subcommand] = argv[0] === 'gh' ? ghWords(argv.slice(1)) : []
  // Not `'set' || 'import'`: the installed-bundle check reads a quoted `import` as a module import.
  return command === 'alias' && /^(set|import)$/.test(subcommand ?? '') ? 'gh' : null
}

function find(line: string): Found {
  const { invocations, opaque, code } = readShell(line)
  const actions = new Set<GitAction>()
  const unreadable = new Set<string>()
  const unread = new Set<string>(opaque)
  const aliases: AliasUse[] = []
  const defines = new Set<AliasTool>()
  let indirect = false
  for (const { argv, nested, openEnded } of invocations) {
    const judged = judge(argv)
    if (judged.action !== null) {
      actions.add(judged.action)
      indirect ||= nested || openEnded
    }
    if (judged.unreadable !== null) unreadable.add(judged.unreadable)
    if (argv[0] === 'git') {
      const { subcommand } = gitInvocation(argv)
      if (subcommand !== undefined && EXPANDS.test(subcommand)) {
        unread.add('the git subcommand is held in a variable or substitution')
      } else if (subcommand === undefined && openEnded) {
        unread.add('the git subcommand arrives at run time')
      }
    }
    const use = aliasUse(argv)
    if (use !== null) aliases.push(use)
    const defined = definesAlias(argv)
    if (defined !== null) defines.add(defined)
  }
  if (GATED_WORD.test(line)) for (const reason of unread) unreadable.add(reason)
  if (code.some((source) => codeMayAct(source, line))) {
    unreadable.add('code written in the line for an interpreter may run a git action')
  }
  const supplied = SETTING_VARIABLES.test(line) || SETTING_FILES.test(line)
  for (const use of aliases) use.settings ||= supplied
  return { actions: [...actions], unreadable: [...unreadable], indirect, aliases, defines }
}

/** The gated actions written in the line, without looking any alias up. */
export function readGitActions(line: string): GitActions {
  const { actions, unreadable, indirect } = find(line)
  return { actions, unreadable, indirect }
}

/** The value of an alias, or null when there is none. Throws when it cannot be told. */
export type AliasLookup = (
  tool: AliasTool,
  name: string,
  directories: readonly string[],
) => Promise<string | null>

const quoted = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`

/** The line an alias stands for, with the arguments that follow it. */
function expansion({ tool, args }: AliasUse, value: string): string {
  const command = value.startsWith('!') ? value.slice(1) : `${tool} ${value}`
  return [command, ...args.map(quoted)].join(' ')
}

/** The gated actions of a line, following git and gh aliases. */
export async function resolveGitActions(
  line: string,
  lookup: AliasLookup,
  depth = 0,
): Promise<GitActions> {
  const found = find(line)
  const actions = new Set(found.actions)
  const unreadable = new Set(found.unreadable)
  let { indirect } = found
  for (const use of found.aliases) {
    // The alias that runs is the one the line writes, not the one configured now.
    if (found.defines.has(use.tool)) {
      unreadable.add(`the line defines an alias and then runs ${use.tool} ${use.name}`)
      continue
    }
    if (use.settings) {
      unreadable.add(`the line supplies settings and then runs ${use.tool} ${use.name}`)
      continue
    }
    let value: string | null
    try {
      value = use.inline ?? (await lookup(use.tool, use.name, use.directories))
    } catch {
      unreadable.add(`the ${use.tool} alias ${use.name} cannot be read`)
      continue
    }
    if (value === null) continue
    if (depth >= MAX_ALIAS_DEPTH) {
      unreadable.add('aliases nest too deeply to read')
      continue
    }
    const behind = await resolveGitActions(expansion(use, value), lookup, depth + 1)
    for (const action of behind.actions) actions.add(action)
    for (const reason of behind.unreadable) unreadable.add(reason)
    indirect ||= behind.actions.length > 0
  }
  return { actions: [...actions], unreadable: [...unreadable], indirect }
}

/** One alias from the output of `gh alias list`. Throws on a value it cannot read. */
export function ghAliasValue(listing: string, name: string): string | null {
  for (const line of listing.split('\n')) {
    const at = line.indexOf(':')
    if (at === -1 || line.slice(0, at) !== name) continue
    const value = line.slice(at + 1).trim()
    if (value === '' || /^[|>]/.test(value)) throw new Error('a multi-line gh alias')
    return value.replace(/^(['"])([\s\S]*)\1$/, '$2')
  }
  return null
}
