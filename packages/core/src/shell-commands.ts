// Which programs a Bash line runs, read through wrappers, nested shells, eval and substitutions.
// Splitting the line into words is the Kit's parser. This module only follows what a word runs.
// It is not a shell: nothing is expanded, and what cannot be read is reported as opaque.

import { parseCommand } from '../../../plugins/sdlc-guard/policies/command-parser'
import { HERE_STRING, joinContinuedLines, shellView } from './shell-text'

export type Invocation = {
  /** The program by base name, then its arguments. */
  readonly argv: readonly string[]
  /** Run by another shell, eval, xargs, find, another program or a substitution. */
  readonly nested: boolean
  /** More arguments arrive at run time (`xargs`). */
  readonly openEnded: boolean
}

export type ShellRead = {
  readonly invocations: readonly Invocation[]
  /** Code the line hands an interpreter to run (`python3 -c`, `node -e`). */
  readonly code: readonly string[]
  /** Why something the line runs cannot be read from the line. */
  readonly opaque: readonly string[]
}

const MAX_DEPTH = 4

type Wrapper = {
  /** Options whose value is the next word. */
  readonly values?: readonly string[]
  /** Options whose value is a command line. */
  readonly script?: readonly string[]
  /** Words of its own before the program, such as a duration. */
  readonly positionals?: number
  /** Options under which the program is only described, not run. */
  readonly inert?: readonly string[]
}

const TIMEOUT: Wrapper = { values: ['-s', '--signal', '-k', '--kill-after'], positionals: 1 }

const WRAPPERS: Readonly<Record<string, Wrapper>> = {
  sudo: {
    // One string: the installed-bundle check reads a quoted `from` as a module import.
    values: /* @__PURE__ */ (
      '-u -g -h -p -C -D -r -t -U -R -T --user --group --host --prompt --close-from --chdir ' +
      '--role --type --other-user --chroot --command-timeout'
    ).split(' '),
  },
  doas: { values: ['-u', '-C', '-a'] },
  env: { values: ['-u', '--unset', '-C', '--chdir'], script: ['-S', '--split-string'] },
  time: { values: ['-o', '--output', '-f', '--format'] },
  nice: { values: ['-n', '--adjustment'] },
  ionice: { values: ['-c', '-n', '-p', '--class', '--classdata', '--pid'] },
  nohup: {},
  setsid: {},
  builtin: {},
  command: { inert: ['-v', '-V'] },
  exec: { values: ['-a'] },
  timeout: TIMEOUT,
  gtimeout: TIMEOUT,
  stdbuf: { values: ['-i', '-o', '-e', '--input', '--output', '--error'] },
  flock: {
    values: ['-w', '--timeout', '-E', '--conflict-exit-code'],
    script: ['-c', '--command'],
    positionals: 1,
  },
  xargs: {
    values: [
      '-I',
      '-n',
      '-P',
      '-L',
      '-d',
      '-s',
      '-E',
      '-a',
      '--max-args',
      '--max-procs',
      '--delimiter',
      '--arg-file',
      '--max-lines',
      '--max-chars',
    ],
  },
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])

// The option under which each interpreter takes code from its arguments, short clusters included.
const INLINE_CODE: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^(python|pypy)[\d.]*$/, /^(-[A-Za-z]*c)(.*)$/s],
  [/^(node|nodejs|bun)$/, /^(-pe|-e|-p|--eval|--print)(?:=(.*))?$/s],
  [/^(ruby|perl)[\d.]*$/, /^(-[A-Za-z]*[eE])(.*)$/s],
  [/^php[\d.]*$/, /^(-r)(.*)$/s],
]

/** The code an interpreter's arguments carry, if it takes any from the line. */
function inlineCode(name: string, args: readonly string[]): string | null {
  if (name === 'deno') return args[0] === 'eval' ? args.slice(1).join(' ') : null
  const option = INLINE_CODE.find(([program]) => program.test(name))?.[1]
  if (option === undefined) return null
  for (let index = 0; index < args.length; index++) {
    const found = option.exec(args[index] ?? '')
    if (found !== null) return found[2] || (args[index + 1] ?? '')
    // The first operand is a script file: what follows are its arguments, not the interpreter's.
    if (!args[index]?.startsWith('-')) return null
  }
  return null
}
const KEYWORDS = new Set([
  '{',
  '}',
  '!',
  'then',
  'do',
  'else',
  'elif',
  'if',
  'while',
  'until',
  'coproc',
])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
// A redirection written as its own word. A quoted command line holds spaces and never matches.
const REDIRECT = /^(\d*|&)(>>?\|?|<>|<)(&(\d+|-))?$/
const ATTACHED_REDIRECT = /^(\d*|&)(>>?\|?|<>|<)(?!<)\S+$/
const EXPANSION = /[$`*?]|\{[^}]*,/
const ONLY_EXPANSION = /^\$(\{?\w+\}?|[@*#])$/
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir'])

export function baseName(program: string): string {
  const base = program.split('/').pop() ?? program
  return /\.exe$/i.test(base) ? base.slice(0, -4).toLowerCase() : base
}

export type Unwrapped = {
  /** The program and its arguments, as written. */
  readonly program: readonly string[]
  /** Command lines a wrapper takes as a value (`env -S`, `flock -c`). */
  readonly scripts: readonly string[]
  readonly openEnded: boolean
}

/** The value of `word` when it is one of `options`, attached or in the next word. */
function optionValue(
  options: readonly string[],
  word: string,
  following: string | undefined,
): { value: string; width: number } | null {
  if (options.includes(word)) return { value: following ?? '', width: 2 }
  for (const option of options) {
    if (option.startsWith('--') && word.startsWith(`${option}=`)) {
      return { value: word.slice(option.length + 1), width: 1 }
    }
  }
  // A short cluster such as `-Eu bob`: the first letter that takes a value takes the rest.
  if (!/^-[A-Za-z]{2,}/.test(word)) return null
  for (let at = 1; at < word.length; at++) {
    if (!options.includes(`-${word[at]}`)) continue
    const attached = word.slice(at + 1)
    return attached === '' ? { value: following ?? '', width: 2 } : { value: attached, width: 1 }
  }
  return null
}

/** Drops keywords, assignments, leading redirections and wrappers from a simple command. */
export function unwrap(words: readonly string[]): Unwrapped {
  const scripts: string[] = []
  let openEnded = false
  let index = 0
  const done = (): Unwrapped => ({ program: words.slice(index), scripts, openEnded })
  while (index < words.length) {
    const word = words[index] ?? ''
    if (KEYWORDS.has(word) || ASSIGNMENT.test(word) || ATTACHED_REDIRECT.test(word)) {
      index++
      continue
    }
    if (REDIRECT.test(word)) {
      index += 2
      continue
    }
    if (word === 'function') {
      index += 2
      continue
    }
    const name = baseName(word)
    const wrapper = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined
    if (wrapper === undefined) return done()
    if (name === 'xargs') openEnded = true
    index++
    while (index < words.length) {
      const option = words[index] ?? ''
      if (ASSIGNMENT.test(option)) {
        index++
        continue
      }
      if (!option.startsWith('-')) break
      index++
      if (option === '--') break
      if (wrapper.inert?.includes(option)) return { program: [], scripts, openEnded }
      const script = optionValue(wrapper.script ?? [], option, words[index])
      const value = script ?? optionValue(wrapper.values ?? [], option, words[index])
      if (script !== null) scripts.push(script.value)
      if (value !== null) index += value.width - 1
    }
    index += wrapper.positionals ?? 0
    const trailing = optionValue(wrapper.script ?? [], words[index] ?? '', words[index + 1])
    if (trailing !== null) {
      scripts.push(trailing.value)
      index += trailing.width
    }
  }
  return done()
}

/** A `git ...` argv split into its global options, its `-C` directories and its subcommand. */
export function gitInvocation(argv: readonly string[]): {
  globals: string[]
  directories: string[]
  subcommand: string | undefined
} {
  const takesValue = new Set([
    '-C',
    '-c',
    '--git-dir',
    '--work-tree',
    '--namespace',
    '--config-env',
    '--super-prefix',
    '--attr-source',
  ])
  const directories: string[] = []
  let index = 1
  while (index < argv.length) {
    const token = argv[index] ?? ''
    if (takesValue.has(token)) {
      if (token === '-C') directories.push(argv[index + 1] ?? '')
      index += 2
      continue
    }
    if (token.startsWith('-')) {
      index++
      continue
    }
    break
  }
  return { globals: argv.slice(1, index), directories, subcommand: argv[index] }
}

/** The command line a shell is given, or whether it reads one from its input. */
function shellInput(args: readonly string[]): { script?: string; fromInput: boolean } {
  let index = 0
  let commandString = false
  while (index < args.length && /^[-+]./.test(args[index] ?? '')) {
    const option = args[index] ?? ''
    index++
    if (option === '--') break
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(option)) commandString = true
    if (/^[-+][A-Za-z]*[oO]$/.test(option) || /^--(rcfile|init-file)$/.test(option)) index++
  }
  const operand = args[index]
  if (commandString) return { script: operand ?? '', fromInput: false }
  if (operand === HERE_STRING) return { script: args[index + 1] ?? '', fromInput: false }
  return { fromInput: operand === undefined }
}

type Reading = { invocations: Invocation[]; opaque: string[]; code: string[] }

function readScript(script: string, depth: number, into: Reading): void {
  if (ONLY_EXPANSION.test(script.trim())) {
    into.opaque.push('the line runs a command line held in a variable')
    return
  }
  readLine(script, depth + 1, into)
}

/** The command lines and commands that a program's own arguments run. */
function follow(argv: readonly string[], piped: boolean, depth: number, into: Reading): void {
  const name = argv[0] ?? ''
  const args = argv.slice(1)
  if (SHELLS.has(name)) {
    const input = shellInput(args)
    if (input.script !== undefined) readScript(input.script, depth, into)
    else if (input.fromInput && piped) into.opaque.push('a shell reads its script from a pipe')
  } else if (name === 'eval') {
    readScript(args.join(' '), depth, into)
  } else if (name === 'su') {
    const at = args.findIndex((arg) => arg === '-c' || arg === '--command')
    if (at !== -1) readScript(args[at + 1] ?? '', depth, into)
  } else if (name === 'find') {
    for (let index = 0; index < args.length; index++) {
      if (!FIND_EXEC.has(args[index] ?? '')) continue
      const end = args.findIndex((arg, at) => at > index && (arg === ';' || arg === '+'))
      readWords(args.slice(index + 1, end === -1 ? args.length : end), false, true, depth + 1, into)
    }
  } else if (name === 'git') {
    followGit(argv, depth, into)
  } else {
    const code = inlineCode(name, args)
    if (code !== null) into.code.push(code)
  }
}

function followGit(argv: readonly string[], depth: number, into: Reading): void {
  const { globals, subcommand } = gitInvocation(argv)
  const rest = argv.slice(globals.length + 2)
  if (subcommand === 'submodule' && rest.includes('foreach')) {
    const script = rest.slice(rest.indexOf('foreach') + 1).filter((word) => word !== '--recursive')
    readScript(script.join(' '), depth, into)
  } else if (subcommand === 'bisect' && rest[0] === 'run') {
    readWords(rest.slice(1), false, true, depth + 1, into)
  } else if (subcommand === 'rebase') {
    for (let index = 0; index < rest.length; index++) {
      const found = optionValue(['-x', '--exec'], rest[index] ?? '', rest[index + 1])
      if (found !== null) readScript(found.value, depth, into)
    }
  }
}

function readWords(
  words: readonly string[],
  piped: boolean,
  nested: boolean,
  depth: number,
  into: Reading,
): void {
  const { program, scripts, openEnded } = unwrap(words)
  for (const script of scripts) readScript(script, depth, into)
  const [head, ...args] = program
  if (head === undefined) return
  const name = baseName(head)
  if (name !== '[' && name !== '[[' && EXPANSION.test(name)) {
    into.opaque.push('the program the line runs is held in a variable or substitution')
    return
  }
  const dashed = /^git-(commit|push|send-pack)$/.exec(name)?.[1]
  const argv = dashed === undefined ? [name, ...args] : ['git', dashed, ...args]
  into.invocations.push({ argv, nested, openEnded })
  follow(argv, piped, depth, into)
}

function readLine(line: string, depth: number, into: Reading): void {
  if (depth > MAX_DEPTH) {
    into.opaque.push('the line nests commands too deeply to read')
    return
  }
  const substitutions: string[] = []
  const view = shellView(joinContinuedLines(line), substitutions)
  // An unquoted heredoc body may hold a lone apostrophe, which is not an open quote.
  if (view.unterminated && !/<<(?!<)/.test(view.bare)) {
    into.opaque.push('the line has an unclosed quote')
  }
  // `2>&1` and `>&2` copy a descriptor. The parser would read their `&` as a command boundary.
  for (const { argv, piped } of parseCommand(view.code.replace(/\d*>&(\d+|-)/g, ' '))) {
    readWords(argv, piped, depth > 0, depth, into)
  }
  for (const inner of substitutions) readLine(inner, depth + 1, into)
}

/** Every program a Bash line runs, and what of it cannot be read. */
export function readShell(line: string): ShellRead {
  const into: Reading = { invocations: [], opaque: [], code: [] }
  readLine(line, 0, into)
  return into
}
