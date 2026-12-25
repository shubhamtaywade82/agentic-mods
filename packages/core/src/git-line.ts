// Whether a Bash line reaches its git action on the tree the evidence was measured on.
//
// The evidence gate runs before the whole line. A command earlier in the line can change the tree
// after the gate has passed, and `cd`, `git -C` or `GIT_DIR` can aim the action at a repository the
// evidence says nothing about. So only commands known to leave the tree alone may precede a git
// action. Which lines hold a git action at all stays with `analyzeCommand`; this is not a sandbox.

import { splitSimple } from '../../../plugins/sdlc-guard/policies/bash-control-plane'
import { parseCommand } from '../../../plugins/sdlc-guard/policies/command-parser'
import { gitActionOf, gitInvocation, programOf } from './classify'

export type GitLine = {
  /** Why the recorded evidence cannot cover this line, or null. */
  readonly problem: string | null
  /** For each git action that names a directory: its `cd` and `-C` arguments, in shell order. */
  readonly directories: readonly (readonly string[])[]
}

const LEAVES_TREE_ALONE = new Set([
  ':', '[', 'cat', 'echo', 'false', 'grep', 'head', 'ls', 'printf', 'pwd', 'set', 'tail', 'test',
  'true', 'wc',
])
const GIT_LEAVES_TREE_ALONE = new Set([
  'add', 'diff', 'fetch', 'log', 'push', 'rev-parse', 'show', 'status',
])
const RELOCATION = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)=/
const OTHER_WORK_TREE = /^(--git-dir|--work-tree)(=|$)|^core\.worktree=/i
const UNRESOLVABLE = /^-|^$|[$`*?[{~]/

// `"$(cat <<'EOF' ... EOF)"` is how a multi-line commit message is usually passed. The quoted
// delimiter means the body is never expanded, so the whole substitution is plain text.
const HEREDOC_MESSAGE =
  /\$\(cat <<[ \t]*(['"])([A-Za-z_]\w*)\1\n(?:(?!\2\n)[^\n]*\n)*\2\n[ \t]*\)/g
const READ_ONLY_SUBSTITUTION =
  /\$\((?:cat|date|pwd|git rev-parse|git branch --show-current)(?=[ \t)])[^;&|<>`$()\n]*\)/g
const QUOTED_HEREDOC = /^<<-?[ \t]*(['"])([A-Za-z_]\w*)\1/

type ShellView = {
  /** The line without its comments. */
  code: string
  /** Text outside every quote: where parentheses open a subshell. */
  bare: string
  /** Text outside single quotes and quoted heredocs: where substitutions run. */
  expandable: string
  unterminated: boolean
}

function shellView(line: string): ShellView {
  let code = ''
  let bare = ''
  let expandable = ''
  let quote: '"' | "'" | null = null
  let delimiter: string | null = null
  for (let index = 0; index < line.length; index++) {
    const char = line[index] ?? ''
    if (char === '\\' && quote !== "'") {
      code += char + (line[index + 1] ?? '')
      index++
      continue
    }
    if (quote !== null) {
      code += char
      if (char === quote) quote = null
      else if (quote === '"') expandable += char
      continue
    }
    if (char === '#' && (index === 0 || /[\s;&|()]/.test(line[index - 1] ?? ''))) {
      const end = line.indexOf('\n', index)
      index = (end === -1 ? line.length : end) - 1
      continue
    }
    code += char
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '<' && line[index - 1] !== '<') {
      delimiter ??= QUOTED_HEREDOC.exec(line.slice(index))?.[2] ?? null
    }
    bare += char
    expandable += char
    if (char === '\n' && delimiter !== null) {
      const rest = line.slice(index + 1)
      const end = new RegExp(`^\\t*${delimiter}$`, 'm').exec(rest)
      const length = end === null ? rest.length : end.index + end[0].length
      code += rest.slice(0, length)
      index += length
      delimiter = null
    }
  }
  return { code, bare, expandable, unterminated: quote !== null }
}

function leavesTreeAlone(program: readonly string[]): boolean {
  const name = program[0]
  if (name === undefined) return true
  if (name !== 'git') return LEAVES_TREE_ALONE.has(name)
  const { subcommand } = gitInvocation(program)
  return (
    GIT_LEAVES_TREE_ALONE.has(subcommand ?? '') &&
    !program.some((word) => word.startsWith('--output'))
  )
}

/** Reads a line that `analyzeCommand` reports as holding a git action. Fails closed. */
export function analyzeGitLine(command: string): GitLine {
  const view = shellView(
    command.replace(HEREDOC_MESSAGE, 'message').replace(READ_ONLY_SUBSTITUTION, 'value'),
  )
  let problem: string | null = view.unterminated ? 'the line has an unclosed quote' : null
  // What earlier commands in the line did to the tree; it matters once a git action follows.
  let earlier: string | null = null
  let actions = 0
  const directories: string[][] = []
  const changedInto: string[] = []
  // `2>&1` and `>&2` copy a descriptor. The parser would read their `&` as a command boundary.
  for (const { argv } of parseCommand(view.code.replace(/\d*>&(\d+|-)/g, ' '))) {
    if (argv.some((word) => RELOCATION.test(word))) {
      problem ??= 'a GIT_ variable points git at another repository'
    }
    const write = splitSimple(argv)
    const program = programOf(write.words)
    // A redirection is opened before its command runs, the git action's own included.
    if (write.targets.length > 0) earlier ??= 'the line writes a file before a git action'
    const action = gitActionOf(program)
    if (action !== null) {
      actions++
      problem ??= earlier
      // `env --chdir=../x git push` and `sudo -D /x git push` move the action with no `cd` or `-C`.
      const wrapper = write.words.slice(0, write.words.length - program.length)
      if (wrapper.some((word) => word.startsWith('-'))) {
        problem ??= 'a wrapper option can move the git action elsewhere'
      }
      const git = program[0] === 'git' ? gitInvocation(program) : null
      if (git?.globals.some((option) => OTHER_WORK_TREE.test(option))) {
        problem ??= 'the git action is aimed at another work tree'
      }
      const path = [...changedInto, ...(git?.directories ?? [])]
      if (path.some((directory) => UNRESOLVABLE.test(directory))) {
        problem ??= 'the directory of the git action cannot be resolved'
      } else if (path.length > 0) {
        directories.push(path)
      }
      if (action === 'commit') earlier ??= 'a commit earlier in the line moves HEAD'
    } else if (program[0] === 'cd' || program[0] === 'pushd') {
      changedInto.push(program.length === 2 ? (program[1] ?? '') : '')
    } else if (program[0] === 'popd') {
      changedInto.push('')
    } else if (!leavesTreeAlone(program)) {
      earlier ??= `the line runs ${program[0]} before a git action`
    }
  }
  if (actions === 0) problem ??= 'the git action cannot be located in the line'
  // `<(...)` and `>(...)` run a command too, before the program that reads them.
  if (/\$\(|`/.test(view.expandable) || /[<>]\(/.test(view.bare)) {
    problem ??= 'the line runs a command substitution'
  }
  if (changedInto.length > 0 && /[()]/.test(view.bare)) {
    problem ??= 'a subshell hides where the git action runs'
  }
  return { problem, directories }
}
