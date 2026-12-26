// What the pane tracks while Claude works: one tree of the current turn (the main agent, its
// subagents, every tool call) and the files they touched. Pure; the hooks in register.tsx feed it.

import {
  closeNode,
  hasParentSegment,
  isAbsolutePath,
  normalizePath,
  redact,
  type FileTouch,
  type NodeStatus,
  type TraceNode,
} from '@agentic-mods/core'

export const MAIN = 'main'

// The subagent is drawn from agent.spawn, so the call that starts it would be a second row for it.
const HIDDEN_TOOLS = new Set(['Agent', 'Task'])
const WRITES = new Set(['Edit', 'Write', 'NotebookEdit'])
const MAX_LABEL = 60

export const isRunning = (node: TraceNode): boolean => node.status === 'running'
export const isDrawn = (tool: string): boolean => !HIDDEN_TOOLS.has(tool)

/** The first line, cut to fit. Secrets go first: one cut short would no longer be recognised. */
export function clip(text: string, max = MAX_LABEL): string {
  const line = redact(text).trim().split('\n')[0] ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

function field(call: object, key: string): string {
  const value = (call as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : ''
}

/** A path inside the session's folder as relative to it; any other path as it is. */
export function shownPath(path: string, cwd: string): string {
  const clean = normalizePath(path)
  const root = `${normalizePath(cwd).replace(/\/$/, '')}/`
  return cwd !== '' && clean.startsWith(root) ? clean.slice(root.length) : clean
}

/** The file a call reads or writes, or null for a call that names none. */
export function fileOf(tool: string, call: object, cwd: string): FileTouch | null {
  const path = field(call, 'file_path') || field(call, 'notebook_path')
  if (path === '') return null
  return { path: shownPath(path, cwd), op: WRITES.has(tool) ? 'write' : 'read' }
}

/** One line for a call: its tool, then what it works on. */
export function labelOf(tool: string, call: object, file: FileTouch | null): string {
  // The description, where there is one, says what a command is for in fewer words.
  const about =
    file?.path ??
    ['description', 'command', 'pattern', 'query', 'url']
      .map((key) => field(call, key))
      .find(Boolean)
  const name = tool.startsWith('mcp__') ? tool.split('__').slice(1).join(' ') : tool
  return about === undefined ? name : `${name}: ${clip(about)}`
}

/** What is left of the tree when a new turn starts: subagents still at work, and their open calls. */
export function carriedOver(nodes: readonly TraceNode[]): TraceNode[] {
  const agents = new Set(nodes.filter((n) => n.kind === 'agent' && isRunning(n)).map((n) => n.id))
  return nodes
    .filter((n) => agents.has(n.id) || (isRunning(n) && agents.has(n.parentId ?? '')))
    .map((n) =>
      n.kind === 'agent' && !agents.has(n.parentId ?? '') ? { ...n, parentId: MAIN } : n,
    )
}

/** Ends an agent's turn, and the calls of its own that are still open. */
export function endAgent(
  nodes: readonly TraceNode[],
  id: string,
  status: Exclude<NodeStatus, 'running'>,
  at: number,
): TraceNode[] {
  return nodes
    .filter((n) => n.kind === 'tool' && n.parentId === id)
    .reduce(
      (all, n) => closeNode(all, n.id, { status: 'cancelled', at }),
      [...closeNode(nodes, id, { status, at })],
    )
}

/** The files being worked on right now, by path; an edit wins over a read. */
export function filesInUse(nodes: readonly TraceNode[]): Map<string, FileTouch['op']> {
  const inUse = new Map<string, FileTouch['op']>()
  for (const node of nodes) {
    if (!isRunning(node)) continue
    for (const { path, op } of node.files) if (inUse.get(path) !== 'write') inUse.set(path, op)
  }
  return inUse
}

/** A touched file that lies inside the session's folder, the only ones whose imports are read. */
export function isInside(path: string): boolean {
  return !isAbsolutePath(path) && !hasParentSegment(path)
}
