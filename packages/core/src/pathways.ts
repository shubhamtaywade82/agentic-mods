// packages/core/src/pathways.ts
//
// SPEC §12.3 — one authority for all 8 policy routes.
//
// Each route that Claude Code / mods can trigger (native tool calls, MCP,
// subagent calls, process.run, interactive process, fs writes, $.http,
// git/external side effects) is judged here, so no route can bypass the
// central engine by string-matching alone. Every route returns a Decision
// in { allow, warn, block } plus a policy id and message.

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

const DESTRUCTIVE_TOOL = /delete|drop|destroy|force.?push|reset.?hard/i

export function decidePathway(input: PathwayInput): Decision {
  const mode = input.mode ?? 'enforce'
  const policyId = POLICY_ID[input.route]

  if (input.route === 'process-run' || input.route === 'interactive-process') {
    const argv = input.argv ?? []
    const r = decideProcess(argv)
    if (r.kind === 'allow') return allowed(policyId)
    return violation(mode, policyId, r.reason)
  }

  if (input.route === 'native-tool') {
    return allowed(policyId)
  }

  if (input.route === 'mcp-tool') {
    const tool = input.tool ?? ''
    if (DESTRUCTIVE_TOOL.test(tool)) {
      return violation(mode, policyId, `mcp tool ${tool} requires approval`, 'requires human approval')
    }
    return allowed(policyId)
  }

  if (input.route === 'subagent-tool') {
    return allowed(policyId)
  }

  if (input.route === 'fs-write') {
    const p = input.path ?? ''
    if (p === '') {
      return violation(mode, policyId, 'fs-write missing path', 'requires human approval')
    }
    if (/(^|\/)\.env|secret|credential/i.test(p)) {
      return violation(mode, policyId, `sensitive path ${p}`, 'requires human approval')
    }
    return allowed(policyId)
  }

  if (input.route === 'http-request') {
    const url = input.url ?? ''
    if (url === '') {
      return violation(mode, policyId, 'http-request missing url', 'requires human approval')
    }
    return allowed(policyId)
  }

  if (input.route === 'git-external') {
    const argv = input.argv ?? []
    if (argv.length > 0) {
      const r = decideProcess(argv)
      if (r.kind !== 'allow') return violation(mode, policyId, r.reason)
    }
    return allowed(policyId)
  }

  return violation(mode, policyId, `${input.route} not yet classified by central engine`, 'requires human approval')
}