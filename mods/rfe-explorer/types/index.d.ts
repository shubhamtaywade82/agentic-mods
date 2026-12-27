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

// The live search after `/rfe search <query>`: what `kit code search` answered, parsed strictly. A kit answer
// with any other shape is an outcome of status 'failed' with its reason, never a list of matches.
export type RfeLiveMatch = {
  id: string
  kind: string
  label: string
  file?: string
  matchedBy?: string
}

export type RfeLiveSearch = {
  query: string
  revision: string
  dirty: boolean
  stale: boolean
  notes: string[]
  matches: RfeLiveMatch[]
}

export type RfeLiveOutcome =
  | { status: 'ok'; search: RfeLiveSearch }
  | { status: 'disabled' | 'unavailable' | 'refused' | 'unsupported' | 'failed'; message: string }

export type RfeLiveState = { query: string | null; outcome: RfeLiveOutcome | null }

// The live view: the Rails files of the session, each with the kit's last answer in compact form. `isOlder`
// means the working tree changed after that answer. Mirrors packages/core/src/rfe-follow.ts.
export type RfeFollowList = { count: number; rows: string[]; keys: string[] }

export type RfeFollowAnswer = {
  revision: string
  dirty: boolean
  stale: boolean
  symbols: RfeFollowList
  direct: RfeFollowList
  // Null in a quick answer, read from source alone: unknown, not none.
  transitive: RfeFollowList | null
  data: RfeFollowList | null
  tests: RfeFollowList
}

export type RfeProblem = { text: string; step: string | null }

export type RfeFollowedFile = {
  path: string
  changed: boolean
  answer: RfeFollowAnswer | null
  isOlder: boolean
  isDue: boolean
  isFullDue: boolean
  problem: RfeProblem | null
}

export type RfeFollowState = {
  files: RfeFollowedFile[]
  asking: { path: string; since: number } | null
  completing: { path: string; since: number } | null
  quick: 'unknown' | 'yes' | 'no'
  lastChangeAt: number
  lastDoneAt: number
  lastTookMs: number
  isTurnOver: boolean
}

// 'blocked' until the person does the one step in `problem`.
export type RfeSetup = { state: 'unchecked' | 'ok' | 'blocked'; problem: RfeProblem | null }

declare module 'claude-code' {
  interface PluginState {
    'rfe-explorer': {
      view: Shaped<RfeExplorerState>
      live: Shaped<RfeLiveState>
      follow: Shaped<RfeFollowState>
      setup: Shaped<RfeSetup>
      now: number
      // Which view the pane shows, and whether it has opened by itself already.
      shown: 'live' | 'saved'
      hasOpened: boolean
    }
  }
}
