export type AgentRow = {
  id: string
  parentId: string | null
  subagentType: string
  description: string
  status: 'running' | 'completed' | 'failed' | 'stopped'
  toolCalls: number
  files: string[]
  line: string
  isReview: boolean
  depth: number
}

/** One row of the live tree: the main agent, a subagent or a tool call. TraceNode in the core. */
export type LiveNode = {
  readonly id: string
  readonly kind: 'main' | 'agent' | 'tool'
  readonly parentId: string | null
  readonly label: string
  readonly status: 'running' | 'completed' | 'failed' | 'cancelled'
  readonly durationMs: number
  readonly files: { readonly path: string; readonly op: 'read' | 'write' | 'delete' }[]
  readonly note: string
  readonly startedAt: number
}

/** One file the session touched, and which of the others it imports. TouchedFile in the core. */
export type LiveFile = {
  readonly path: string
  readonly changed: boolean
  readonly agents: readonly string[]
  readonly imports: readonly string[]
}

/** Whether the pane has opened by itself this session, and whether there was room for it. */
export type AutoOpen = 'not yet' | 'placed' | 'no room'

declare module 'claude-code' {
  interface PluginState {
    'mission-control': {
      agents: Shaped<AgentRow[]>
      tree: Shaped<LiveNode[]>
      files: Shaped<LiveFile[]>
      now: number
      autoOpen: AutoOpen
    }
  }
}
