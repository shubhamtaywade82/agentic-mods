// packages/core/src/pathways.ts
//
// NEMESIS §12.3 — one authority for all 8 policy routes.
//
// Each route that Claude Code / mods can trigger (native tool calls, MCP,
// subagent calls, process.run, interactive process, fs writes, $.http,
// git/external side effects) is judged here, so no route can bypass the
// central engine by string-matching alone. Every route returns a Decision
// in { allow, warn, block } plus a policy id and message.
//
// Slice 1: route surface + dispatch. Routes without a dedicated classifier
// yet are conservative (block on destructive intent unknown -> ask), and are
// refined in later slices (argv-based process, fs-path, http-host, git).

import { allowed, type Decision, type Mode, violation } from './policy.js'
import { decideProcess } from './command-policy.js'

export type PolicyRoute =
  | 'native-tool'
  | 'mcp-tool'
  | 'subagent-tool'
  | 'process-run'
  | 'interactive-process'
  | 'fs-write'
  | 'http-request'
  | 'git-external'

export const POLICY_ROUTES: readonly PolicyRoute[] = [
  'native-tool',
  'mcp-tool',
  'subagent-tool',
  'process-run',
  'interactive-process',
  'fs-write',
  'http-request',
  'git-external',
] as const

export type PathwayInput = {
  readonly route: PolicyRoute
  readonly mode?: Mode
  readonly argv?: readonly string[]
  readonly command?: string
  readonly path?: string
  readonly url?: string
  readonly tool?: string
}

const POLICY_ID: Record<PolicyRoute, string> = {
  'native-tool': 'POL-07',
  'mcp-tool': 'POL-02',
  'subagent-tool': 'POL-09',
  'process-run': 'POL-01',
  'interactive-process': 'POL-01',
  'fs-write': 'POL-02',
  'http-request': 'POL-05',
  'git-external': 'POL-01',
}

/** Stub: refined per route in later slices. */
export function decidePathway(input: PathwayInput): Decision {
  const mode = input.mode ?? 'enforce'
  const policyId = POLICY_ID[input.route]

  if (input.route === 'process-run' || input.route === 'interactive-process') {
    const argv = input.argv ?? []
    const r = decideProcess(argv)
    if (r.kind === 'allow') return allowed(policyId)
    if (r.kind === 'ask') return violation(mode, policyId, r.reason)
    return violation(mode, policyId, r.reason)
  }

  // Conservative default for routes not yet classified: require approval
  // rather than silently allowing (fail closed, §6).
  return violation(mode, policyId, `${input.route} not yet classified by central engine`, 'requires human approval')
}
