// The execution tree of an agentic run: main agent -> subagents -> tool calls, with parent/child
// links, per-node status and time, and the files each node touched.
//
// The tree is a plain list of nodes changed only by the pure functions here, so a holder can keep
// it wherever its host keeps values. `InMemoryTrace` holds one in memory (the trace mod);
// mission-control keeps one in the engine's session state, where it survives a hot reload.
//
// It is BOUNDED: past the cap (default 500) the oldest leaves are dropped, never the main agent
// and never a node with children.

/** Status of a node in the execution tree. */
export type NodeStatus = 'running' | 'completed' | 'failed' | 'cancelled'

/** Kind of node: the root main agent, a spawned subagent, or a tool call. */
export type NodeKind = 'main' | 'agent' | 'tool'

/** A file the node is known to have read or written. */
export interface FileTouch {
  readonly path: string
  readonly op: 'read' | 'write' | 'delete'
}

/** A node in the execution tree. */
export interface TraceNode {
  /** Stable id; main agent is always 'main'. */
  readonly id: string
  readonly kind: NodeKind
  /** Parent id; the main agent has no parent. */
  readonly parentId: string | null
  /** Tool name for tool nodes, agent role for agent nodes. */
  readonly label: string
  readonly status: NodeStatus
  /** Wall-clock ms, filled when the node completes. */
  readonly durationMs: number
  /** Files this node touched (agents aggregate their children's touches). */
  readonly files: FileTouch[]
  /** Free-form detail (denial reason, error message, etc.). */
  readonly note: string
  /** When the node started, for ordering and running time. */
  readonly startedAt: number
}

/** A point-in-time snapshot of the trace, safe to render or serialize. */
export interface TraceSnapshot {
  readonly nodes: readonly TraceNode[]
  readonly edges: ReadonlyArray<{ from: string; to: string }>
}

/** Default cap; older leaves are dropped past this to bound memory. */
export const DEFAULT_MAX_NODES = 500

export type OpenNode = {
  readonly id: string
  readonly kind: NodeKind
  readonly parentId: string | null
  readonly label: string
  readonly at: number
  readonly files?: FileTouch[]
}

export type CloseNode = {
  readonly status: Exclude<NodeStatus, 'running'>
  readonly at: number
  readonly note?: string
}

/** Adds a running node. An id that is there already (a resumed agent) runs again in its place. */
export function openNode(
  nodes: readonly TraceNode[],
  input: OpenNode,
  maxNodes = DEFAULT_MAX_NODES,
): TraceNode[] {
  const node: TraceNode = {
    id: input.id,
    kind: input.kind,
    parentId: input.parentId,
    label: input.label,
    status: 'running',
    durationMs: 0,
    files: input.files ?? [],
    note: '',
    startedAt: input.at,
  }
  if (nodes.some((n) => n.id === node.id)) return nodes.map((n) => (n.id === node.id ? node : n))
  return evict([...nodes, node], maxNodes)
}

/** Ends a running node. One that has ended keeps the status and time it ended with. */
export function closeNode(nodes: readonly TraceNode[], id: string, end: CloseNode): TraceNode[] {
  return nodes.map((n) =>
    n.id !== id || n.status !== 'running'
      ? n
      : {
          ...n,
          status: end.status,
          note: end.note ?? n.note,
          durationMs: Math.max(0, end.at - n.startedAt),
        },
  )
}

/** Adds a file to a node and to every agent above it, the main agent included. */
function touchNode(nodes: readonly TraceNode[], id: string, touch: FileTouch): TraceNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const touched = new Set<string>()
  let at = byId.get(id)
  while (at !== undefined && !touched.has(at.id)) {
    touched.add(at.id)
    at = byId.get(at.parentId ?? '')
  }
  return nodes.map((n) => (touched.has(n.id) ? { ...n, files: [...n.files, touch] } : n))
}

/** Drops the oldest leaves first once past the cap, never the main node. */
function evict(nodes: TraceNode[], maxNodes: number): TraceNode[] {
  const kept = [...nodes]
  while (kept.length > maxNodes) {
    const parents = new Set(kept.map((n) => n.parentId))
    const victim = kept.findIndex((n) => n.kind !== 'main' && !parents.has(n.id))
    if (victim < 0) break
    kept.splice(victim, 1)
  }
  return kept
}

/**
 * The nodes worth drawing in `max` rows, in order: running ones with the agents above them, then
 * the newest agents, then the newest tool calls.
 */
export function fitNodes(nodes: readonly TraceNode[], max: number): TraceNode[] {
  if (nodes.length <= max) return [...nodes]
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const kept = new Set<string>()
  const keep = (node: TraceNode): void => {
    const missing: string[] = []
    let at: TraceNode | undefined = node
    while (at !== undefined && !kept.has(at.id) && !missing.includes(at.id)) {
      missing.push(at.id)
      at = byId.get(at.parentId ?? '')
    }
    if (kept.size + missing.length <= max) for (const id of missing) kept.add(id)
  }
  const newest = [...nodes].reverse()
  for (const n of newest) if (n.kind === 'main') keep(n)
  for (const n of newest) if (n.status === 'running') keep(n)
  for (const n of newest) if (n.kind === 'agent') keep(n)
  for (const n of newest) keep(n)
  return nodes.filter((n) => kept.has(n.id))
}

/** One tree held in memory. `at` is the caller's clock; left out, the wall clock. */
export class InMemoryTrace {
  private nodes: TraceNode[] = []
  private seq = 0

  constructor(private readonly maxNodes = DEFAULT_MAX_NODES) {}

  /** Open a new node under `parentId` (or root when null). Returns its id. */
  open(input: { kind: NodeKind; label: string; parentId?: string | null; at?: number }): string {
    const id = input.kind === 'main' ? 'main' : `n${(this.seq += 1)}`
    this.nodes = openNode(
      this.nodes,
      { ...input, id, parentId: input.parentId ?? null, at: input.at ?? Date.now() },
      this.maxNodes,
    )
    return id
  }

  /** Mark a node complete, failed, or cancelled and record duration + note. */
  close(id: string, end: Omit<CloseNode, 'at'> & { at?: number }): void {
    this.nodes = closeNode(this.nodes, id, { ...end, at: end.at ?? Date.now() })
  }

  /** Attach a file touch to a node (and bubble to its agent ancestors). */
  touchFile(id: string, touch: FileTouch): void {
    this.nodes = touchNode(this.nodes, id, touch)
  }

  snapshot(): TraceSnapshot {
    const edges = this.nodes.flatMap((n) =>
      n.parentId === null ? [] : [{ from: n.parentId, to: n.id }],
    )
    return { nodes: this.nodes, edges }
  }

  get(id: string): TraceNode | undefined {
    return this.nodes.find((n) => n.id === id)
  }

  /** Reset the store (e.g. on session start). */
  reset(): void {
    this.nodes = []
    this.seq = 0
  }
}

export type TreeLine = { prefix: string; node: TraceNode }

/** The nodes as tree rows in draw order, each with its ├─ / └─ connector prefix. */
export function treeLines(snap: Pick<TraceSnapshot, 'nodes'>): TreeLine[] {
  const ids = new Set(snap.nodes.map((n) => n.id))
  const byParent = new Map<string | null, TraceNode[]>()
  for (const n of snap.nodes) {
    // A node whose parent was dropped is drawn at the root rather than nowhere.
    const parent = n.parentId !== null && ids.has(n.parentId) ? n.parentId : null
    byParent.set(parent, [...(byParent.get(parent) ?? []), n])
  }
  const lines: TreeLine[] = []
  const walk = (parentId: string | null, indent: string, isRoot: boolean): void => {
    const children = byParent.get(parentId) ?? []
    children.forEach((node, index) => {
      const isLast = index === children.length - 1
      lines.push({ prefix: isRoot ? '' : `${indent}${isLast ? '└─ ' : '├─ '}`, node })
      walk(node.id, isRoot ? '' : `${indent}${isLast ? '   ' : '│  '}`, false)
    })
  }
  walk(null, '', true)
  return lines
}

/** How long a node took. A running one counts up to `now` in whole seconds, or says nothing. */
export function durationLabel(node: TraceNode, now?: number): string {
  const isRunning = node.status === 'running'
  if (isRunning ? now === undefined : node.durationMs === 0) return ''
  const seconds = (isRunning ? Math.max(0, (now ?? 0) - node.startedAt) : node.durationMs) / 1000
  if (seconds >= 60)
    return `${Math.floor(seconds / 60)}m ${String(Math.floor(seconds % 60)).padStart(2, '0')}s`
  return isRunning ? `${Math.floor(seconds)}s` : `${seconds.toFixed(1)}s`
}

/** Render a trace snapshot as a connector-drawn tree (for /trace-tree in plain text). */
export function renderTree(snap: TraceSnapshot): string {
  if (snap.nodes.length === 0) return '(empty)'
  return treeLines(snap)
    .map(({ prefix, node }) => {
      const files = node.files.length > 0 ? ` · ${node.files.length} file(s)` : ''
      const note = node.note ? ` — ${node.note}` : ''
      const duration = durationLabel(node)
      return `${prefix}${iconFor(node.status)} ${node.label}  ${node.status}${duration ? ` ${duration}` : ''}${files}${note}`
    })
    .join('\n')
}

function iconFor(status: NodeStatus): string {
  switch (status) {
    case 'running':
      return '●'
    case 'completed':
      return '✓'
    case 'failed':
      return '✗'
    case 'cancelled':
      return '⊘'
  }
}
