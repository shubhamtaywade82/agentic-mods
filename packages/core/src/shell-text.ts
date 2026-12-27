// A Bash line seen the way the shell reads its quotes: without comments, with what expands kept
// apart from what does not.

export const QUOTED_HEREDOC = /^<<-?[ \t]*(['"])([A-Za-z_]\w*)\1/

/** What stands in `code` for a command substitution that was collected. */
export const SUBSTITUTION = '$SUB'

/** What stands in `code` for `<<<`, which the Kit's parser would read as a heredoc. */
export const HERE_STRING = '__here_string__'

export type ShellView = {
  /** The line without its comments. */
  code: string
  /** Text outside every quote: where parentheses open a subshell. */
  bare: string
  /** Text outside single quotes and quoted heredocs: where substitutions run. */
  expandable: string
  unterminated: boolean
}

/** A backslash at the end of a line joins it to the next one. */
export function joinContinuedLines(line: string): string {
  return line.replace(/(?<!\\)((?:\\\\)*)\\\r?\n/g, '$1')
}

/** Where the quoted heredoc opened at `at` ends, or `at` when there is none. */
function heredocEnd(line: string, at: number): number {
  const delimiter = QUOTED_HEREDOC.exec(line.slice(at))?.[2]
  const newline = line.indexOf('\n', at)
  if (delimiter === undefined || newline === -1) return at
  const rest = line.slice(newline + 1)
  const end = new RegExp(`^\\t*${delimiter}$`, 'm').exec(rest)
  return end === null ? line.length - 1 : newline + end.index + end[0].length
}

/** The index of the parenthesis closing the one at `open`, or -1. */
function closingParen(line: string, open: number): number {
  let depth = 0
  let quote: '"' | "'" | null = null
  for (let index = open; index < line.length; index++) {
    const char = line[index]
    if (char === '\\' && quote !== "'") index++
    else if (quote !== null) quote = char === quote ? null : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === '<' && line[index + 1] === '<') index = heredocEnd(line, index)
    else if (char === '(') depth++
    else if (char === ')' && --depth === 0) return index
  }
  return -1
}

/** The command substitution starting at `at`: its last index and the line inside it. */
function substitutionAt(line: string, at: number): { end: number; inner: string | null } | null {
  if (line[at] === '`') {
    const end = line.indexOf('`', at + 1)
    return end === -1 ? null : { end, inner: line.slice(at + 1, end) }
  }
  if (line[at] !== '$' || line[at + 1] !== '(') return null
  const end = closingParen(line, at + 1)
  if (end === -1) return null
  // `$((...))` is arithmetic: nothing in it is a command.
  return { end, inner: line[at + 2] === '(' ? null : line.slice(at + 2, end) }
}

/**
 * Reads the quotes and comments of a line. With `substitutions`, each command substitution is
 * replaced in `code` by a placeholder and the line inside it is collected there.
 */
export function shellView(line: string, substitutions?: string[]): ShellView {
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
    if (substitutions !== undefined && quote === null && line.startsWith('<<<', index)) {
      code += ` ${HERE_STRING} `
      index += 2
      continue
    }
    if (substitutions !== undefined && quote !== "'") {
      const found = substitutionAt(line, index)
      if (found !== null) {
        if (found.inner !== null) substitutions.push(found.inner)
        code += SUBSTITUTION
        index = found.end
        continue
      }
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
