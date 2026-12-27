// The files a run touched and how they link: which of them imports which. Built only from the files
// the run touched, never from a scan of the repository.

import { buildRubyGraph, buildTypeScriptGraph } from './imports'

export type TouchedFile = {
  readonly path: string
  /** Edited or written at least once, not only read. */
  readonly changed: boolean
  /** Ids of the agents that touched it. */
  readonly agents: readonly string[]
  /** The other touched files it imports. */
  readonly imports: readonly string[]
}

const MAX_FILES = 40
const TYPESCRIPT = /\.[cm]?[jt]sx?$/
const RUBY = /\.rb$/

/** True for a file whose imports can be read. */
export function hasImports(path: string): boolean {
  return TYPESCRIPT.test(path) || RUBY.test(path)
}

/** Records one touch. Each file is listed once, the latest touched last, the oldest dropped. */
export function touchFile(
  files: readonly TouchedFile[],
  touch: { path: string; changed: boolean; agentId: string },
): TouchedFile[] {
  const known = files.find((file) => file.path === touch.path)
  const agents = known?.agents ?? []
  const next: TouchedFile = {
    path: touch.path,
    changed: touch.changed || known?.changed === true,
    agents: agents.includes(touch.agentId) ? agents : [...agents, touch.agentId],
    imports: known?.imports ?? [],
  }
  return [...files.filter((file) => file !== known), next].slice(-MAX_FILES)
}

/** Sets each file's links from the sources at hand; a file with no source keeps the links it had. */
export function linkFiles(
  files: readonly TouchedFile[],
  sources: ReadonlyMap<string, string>,
): TouchedFile[] {
  // A file with no source still has to be there to be linked to, hence the empty text.
  const textOf = (pattern: RegExp): Map<string, string> =>
    new Map(
      files
        .filter((file) => pattern.test(file.path))
        .map((file) => [file.path, sources.get(file.path) ?? '']),
    )
  const graph = new Map([
    ...buildTypeScriptGraph(textOf(TYPESCRIPT)),
    ...buildRubyGraph(textOf(RUBY)),
  ])
  return files.map((file) =>
    sources.has(file.path) ? { ...file, imports: [...(graph.get(file.path) ?? [])] } : file,
  )
}

export type FileLine = { prefix: string; file: TouchedFile; isRepeat: boolean }

/**
 * The files as rows, each under the first file that imports it. A second mention is one row that is
 * not expanded again, so a cycle ends. Files with no link come last.
 */
export function fileLines(files: readonly TouchedFile[]): FileLine[] {
  const byPath = new Map(files.map((file) => [file.path, file]))
  const importsOf = (file: TouchedFile): TouchedFile[] =>
    file.imports.flatMap((path) => byPath.get(path) ?? [])
  const imported = new Set(files.flatMap((file) => importsOf(file).map((target) => target.path)))
  const drawn = new Set<string>()
  const lines: FileLine[] = []
  const walk = (file: TouchedFile, prefix: string, indent: string): void => {
    const isRepeat = drawn.has(file.path)
    drawn.add(file.path)
    lines.push({ prefix, file, isRepeat })
    if (isRepeat) return
    const targets = importsOf(file)
    targets.forEach((target, index) => {
      const isLast = index === targets.length - 1
      walk(target, `${indent}${isLast ? '└' : '├'}─▶ `, `${indent}${isLast ? ' ' : '│'}   `)
    })
  }
  const linked = files.filter((file) => importsOf(file).length > 0)
  // Files nothing imports first, then whatever a cycle left out, then the ones with no link.
  for (const file of linked) if (!imported.has(file.path)) walk(file, '', '')
  for (const file of linked) if (!drawn.has(file.path)) walk(file, '', '')
  for (const file of files) if (!drawn.has(file.path)) walk(file, '', '')
  return lines
}
