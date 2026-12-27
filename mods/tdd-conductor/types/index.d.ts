export type GateState = {
  verdict: 'PASS' | 'FAIL' | 'UNKNOWN'
  phase: string
  reason: string
  // Presentation-only: the authoritative TDD phase decision comes from the Kit
  // (nextTddGatePhase). This field records that the stored value is a cache of
  // Kit's decision, never an independent writer. Optional for back-compat with
  // state persisted before this field existed.
  source?: 'kit'
}

declare module 'claude-code' {
  interface PluginState {
    'tdd-conductor': {
      gate: Shaped<GateState>
    }
  }
}
