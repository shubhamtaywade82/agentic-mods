// RP-02 / ADR-ECO-003: the Kit owns the TDD write gate (Kit ADR-0051). This module is the mods'
// bridge to it: tdd-conductor stores the gate phase and reports events, and the Kit decides the
// transition, whether a production write is allowed, and what counts as a test file. Nothing
// here decides anything.
//
// The Kit names are kept, except that isTestPath and productionWriteAllowed carry a kit prefix
// while the local copies in ./tdd still exist (agentic-mods #29 removes them). The lightweight
// subpaths keep zod and the rest of the Kit out of the installed hooks.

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
