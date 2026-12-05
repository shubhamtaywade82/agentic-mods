// Self-contained contract: the validator forbids imports here. The shapes mirror the kit's
// impact-analysis snapshot (.ai-kit/runs/<run>/code-intelligence/impact-analysis.json) as parsed by
// packages/core/src/rfe-snapshot.ts.

export type RfeSymbol = { id: string; kind: string; label: string; file?: string }
export type RfeCaller = RfeSymbol & { confidence: 'explicit' | 'inferred' | 'observed' }
export type RfeDependency = RfeCaller & { relation: string }

export type RfeImpact = {
  provenance: {
    repository: string
    revision: string
    dirty: boolean
    generatedAt: string
    stale: boolean
  }
  changedFiles: string[]
  matchedSymbols: RfeSymbol[]
  invocationCallers: { direct: RfeCaller[]; transitive: RfeCaller[] }
  dataDependencies: RfeDependency[]
  relatedTests: RfeSymbol[]
  unverifiedRisks: string[]
  omitted: number
}

export type RfeExplorerState = {
  // 'idle' before the first refresh; 'disabled' when project.yml does not select the provider;
  // 'empty' when no run has saved a snapshot; 'unavailable' when snapshots exist but none parses.
  status: 'idle' | 'disabled' | 'empty' | 'ready' | 'unavailable'
  runId: string | null
  impact: RfeImpact | null
  freshness: { state: 'current' | 'changed' | 'stale' | 'unknown'; reason: string } | null
  reason: string | null
  loadedAt: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'rfe-explorer': {
      view: Shaped<RfeExplorerState>
    }
  }
}
