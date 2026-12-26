// Whether a subagent a pane shows as running still is. Its end normally arrives as an event, but
// one that comes while the mod reloads is lost. The engine's own list settles it.
//
// Only the list's word ends an agent, never how long it has run. An agent the list leaves out may
// still be at work, since the engine does not list a workflow's agents, so nothing is claimed of it.

import type { NodeStatus } from './trace'

/** The part of `$.agent.list()` this reads. */
export type ListedAgent = { readonly id: string; readonly status: string }

export type Standing = 'live' | 'unlisted' | Exclude<NodeStatus, 'running'>

// `idle` is a teammate that waits for a message: its turn is over, and the next one opens it again.
const ENDED = new Map<string, Exclude<NodeStatus, 'running'>>([
  ['idle', 'completed'],
  ['completed', 'completed'],
  ['failed', 'failed'],
  ['killed', 'cancelled'],
])

export function standingOf(listed: readonly ListedAgent[], id: string): Standing {
  const agent = listed.find((a) => a.id === id)
  return agent === undefined ? 'unlisted' : (ENDED.get(agent.status) ?? 'live')
}
