// What an open incident asks of one Bash command: the strict command profile.
//
// It can only tighten. A command is held when either this repository's danger rules or the Kit's
// guard policy (vendored, see command-policy.ts) would stop or question it, so the hold is never
// looser than what sdlc-guard does in the same session.

import { decideBash } from '../../../plugins/sdlc-guard/policies/decision'
import { analyzeCommand, sortDangers } from './classify'

export type IncidentHold =
  { kind: 'allow' } | { kind: 'deny'; reason: string } | { kind: 'confirm'; reason: string }

export function incidentHold(command: string): IncidentHold {
  const dangers = sortDangers(analyzeCommand(command).dangers)
  const [top] = dangers
  if (top?.level === 'always-block') return { kind: 'deny', reason: top.reason }

  const kit = decideBash(command, { interactive: true })
  if (kit.kind === 'deny') return { kind: 'deny', reason: kit.reason }
  // The pinned Kit asks for human-only operations in interactive Bash. During an incident that
  // question is not a hold: a typed code must never unlock a Kit human-only operation.
  if (kit.kind === 'ask' && kit.detail?.categories.includes('kit.human-only')) {
    return { kind: 'deny', reason: 'a Kit human-only operation is refused during an incident' }
  }

  const reasons = dangers.map((hit) => hit.reason)
  if (kit.kind === 'ask') reasons.push(kit.reason)
  return reasons.length === 0 ? { kind: 'allow' } : { kind: 'confirm', reason: reasons.join('; ') }
}
