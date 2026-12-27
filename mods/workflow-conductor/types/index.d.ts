export type ConductorState = {
  active: boolean
  workflow: string
  task: string
  stage: string
  status: 'active' | 'completed' | 'none'
  blockers: string[]
  // Presentation-only: the authoritative run state comes from the Kit
  // (kit next / kit orchestrate). This field records that the stored value is
  // a cache of Kit's answer, never an independent writer. Optional for
  // back-compat with state persisted before this field existed.
  source?: 'kit'
}

declare module 'claude-code' {
  interface PluginState {
    'workflow-conductor': {
      conductor: Shaped<ConductorState>
    }
  }
}
