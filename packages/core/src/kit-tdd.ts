// RP-02 / ADR-ECO-003: the Kit owns the TDD write gate (Kit ADR-0051). This module is the mods'
// bridge to it: tdd-conductor stores the gate phase and reports events, and the Kit decides the
// transition, whether a production write is allowed, and what counts as a test file. Nothing
// here decides anything.
//
// The Kit names are kept, except that isTestPath and productionWriteAllowed carry a kit prefix
// while the local copies in ./tdd still exist (agentic-mods #29 removes them). The lightweight
// subpaths keep zod and the rest of the Kit out of the installed hooks.

import * as kitGate from '@agentic-sdlc-kit/core/tdd-gate'
import type { TddGatePhase as GatePhase } from '@agentic-sdlc-kit/contracts/tdd-gate'
import type { KitStateRoot } from './kit-state-root'

export {
  isTestPath as kitIsTestPath,
  nextTddGatePhase,
  productionWriteAllowed as kitProductionWriteAllowed,
} from '@agentic-sdlc-kit/core/tdd-gate'
export type {
  TddGateEvent,
  TddGatePhase,
  TddGateTransition,
} from '@agentic-sdlc-kit/contracts/tdd-gate'

// Kit ADR-0052: the Kit decides whether a production write with no TDD cycle in progress is
// refused or only advised. The verdict function ships in a Kit release after 2.9.0, so it is
// looked up, not imported by name: with an older Kit it is absent and tdd-conductor keeps its
// previous rule (productionWriteAllowed). Nothing here decides; the Kit does.

export type KitTddStrictness = 'advisory' | 'enforced' | 'lockdown'
export type KitTddWriteVerdict = { verdict: 'allow' | 'advise' | 'deny'; reason: string }
export type KitTddWriteVerdictFn = (
  phase: GatePhase,
  context: { strictness: KitTddStrictness; governedRunActive: boolean },
) => KitTddWriteVerdict

const candidate = (kitGate as Record<string, unknown>)['tddWriteVerdict']
export const kitTddWriteVerdict: KitTddWriteVerdictFn | null =
  typeof candidate === 'function' ? (candidate as KitTddWriteVerdictFn) : null

/** `.agentic-mods/tdd.json` `strictness`; anything else is the default, advisory. */
export function parseTddStrictness(value: unknown): KitTddStrictness {
  return value === 'enforced' || value === 'lockdown' ? value : 'advisory'
}

/** Where the Kit keeps feature-run state (`<state>/state/feature-runs`), relative inside the repository. */
export function featureRunsDirFor(answer: KitStateRoot | null): string {
  if (answer === null) return '.ai-kit/state/feature-runs'
  const root = answer.projectRoot.replace(/\/+$/, '')
  const state = answer.stateRoot.replace(/\/+$/, '')
  if (state === root) return 'state/feature-runs'
  if (state.startsWith(`${root}/`)) return `${state.slice(root.length + 1)}/state/feature-runs`
  return `${state}/state/feature-runs`
}

/**
 * A Kit feature run with a task that has not completed. Unreadable or unknown content counts as
 * active: a run file that cannot be read is treated as the governed case, the stricter one.
 */
export function featureRunIsActive(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as { tasks?: unknown }
    if (typeof parsed.tasks !== 'object' || parsed.tasks === null) return true
    return Object.values(parsed.tasks as Record<string, unknown>).some(
      (task) => (task as { phase?: unknown } | null)?.phase !== 'completed',
    )
  } catch {
    return true
  }
}
