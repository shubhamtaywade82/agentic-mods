// Self-contained contract: the validator forbids imports here. The shapes mirror the kit's
// `kit context --json` (schema v1) and the core policyVerdict in packages/core/src/kit-context.ts.

export type KitBridgeContext = {
  schemaVersion: 1
  project: { name: string; stacks: readonly string[] }
  constitution: { present: boolean; required: boolean; ruleCount: number; gate: 'passed' | 'failed' | 'blocked' | null }
  files: readonly string[]
  rules: readonly { id: string; title: string; statement: string; status: string; mode: string; matchedFiles: readonly string[] }[]
  patterns: readonly { id: string; name: string; problem: string }[]
  decisions: readonly { id: string; title: string; path: string }[]
  verification: null | { runId: string; status: string; recordedAt: string }
  notes: readonly string[]
}

export type KitBridgeState = {
  // 'idle' before the first refresh, 'ready' with a context, 'unavailable' when the kit could not
  // answer. An unavailable state never reads as a pass.
  status: 'idle' | 'ready' | 'unavailable'
  fetchedAt: string | null
  reason: string | null
  // Whether the project requires a constitution: from the kit's context when there is one, and
  // from project.yml when the kit cannot answer. Consumers fail closed on a required project.
  required: boolean
  verdict:
    | { verdict: 'pass'; reason: string }
    | { verdict: 'not-required'; reason: string }
    | { verdict: 'failing'; reason: string }
    | { verdict: 'unavailable'; reason: string }
  context: KitBridgeContext | null
  changedFiles: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'kit-bridge': {
      context: Shaped<KitBridgeState>
    }
  }
}
