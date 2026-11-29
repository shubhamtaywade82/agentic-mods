export type EvidenceCheck = {
  check: 'build' | 'test' | 'strength' | 'lint' | 'typecheck' | 'security'
  verdict: 'PASS' | 'FAIL' | 'STALE' | 'UNKNOWN'
  reason: string
  ranAt: number | null
  /** Mutation score percentage for the strength check, null for every other check. */
  score?: number | null
  /** The mutation tool that produced the score, null when none ran. */
  tool?: string | null
}

export type EvidenceStatus = {
  overall: 'PASS' | 'FAIL' | 'STALE' | 'UNKNOWN'
  checks: EvidenceCheck[]
  fingerprint: string | null
}

// The test-strength verdict (mods #8). Informational: it does not change `overall`, because the
// mutation stage is opt-in and warn-by-default in the kit. UNKNOWN is never a pass.
export type StrengthVerdict = {
  verdict: 'PASS' | 'FAIL' | 'STALE' | 'UNKNOWN'
  score: number | null
  threshold: number | null
  tool: string | null
  reason: string
}

declare module 'claude-code' {
  interface PluginState {
    'evidence-gate': {
      status: Shaped<EvidenceStatus>
      strength: Shaped<StrengthVerdict>
    }
  }
}
