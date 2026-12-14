// The pure view logic of the kit bridge: what the band, the pane and `/nemesis doctor` say.
// It names the verdict the kit context produced; it never decides one. It is also the only place
// that maps a verdict to a colour, so an unavailable or unknown verdict can never be drawn the
// way a pass is drawn.
import type { KitContextRule, PolicyVerdict } from './kit-context'

export type KitTone = 'success' | 'error' | 'warning' | 'inactive'
export type KitLook = { tone: KitTone; glyph: string }
export type KitSegment = { text: string; tone: KitTone }

// Unknown words fall back to the unavailable look: a verdict the mod cannot name is not a pass.
const UNAVAILABLE: KitLook = { tone: 'warning', glyph: '!' }
const LOOKS: Readonly<Record<string, KitLook>> = {
  pass: { tone: 'success', glyph: '✓' },
  failing: { tone: 'error', glyph: '✗' },
  unavailable: UNAVAILABLE,
  'not-required': { tone: 'inactive', glyph: '○' },
}

export function kitLook(verdict: string): KitLook {
  return LOOKS[verdict] ?? UNAVAILABLE
}

/** Blocking rules first, then advisory ones; the kit's own order is kept inside each group. */
export function rulesBlockingFirst<T extends Pick<KitContextRule, 'mode'>>(rules: readonly T[]): T[] {
  return [...rules.filter((rule) => rule.mode === 'blocking'), ...rules.filter((rule) => rule.mode !== 'blocking')]
}

/** The one-line band above the prompt: the verdict, named and coloured. */
export function kitBandSegments(verdict: PolicyVerdict): KitSegment[] {
  const look = kitLook(verdict.verdict)
  return [{ text: `${look.glyph} kit ${verdict.verdict}: ${verdict.reason}`, tone: look.tone }]
}

export type KitDoctorFacts = {
  /** The version `kit --version` reported, or null when it did not answer usably. */
  kitVersion: string | null
  /** Why the kit did not answer; shown only when kitVersion is null. */
  kitError: string | null
  profilePresent: boolean
  verdict: PolicyVerdict
  fetchStatus: 'idle' | 'ready' | 'unavailable'
  fetchedAt: string | null
  fetchReason: string | null
  changedFiles: number
}

function fetchLines(facts: KitDoctorFacts): string[] {
  if (facts.fetchStatus === 'ready') return [`  ok    context fetched at ${facts.fetchedAt ?? 'an unknown time'}`]
  if (facts.fetchStatus === 'unavailable') {
    return [`  FAIL  context unavailable: ${facts.fetchReason ?? 'no reason recorded'}`]
  }
  return ['  warn  no context fetched yet: run /kit-context']
}

/** The diagnosis `/nemesis doctor` prints. Every failure is named; no line reads as a pass unless it is one. */
export function kitDoctorLines(facts: KitDoctorFacts): string[] {
  const kitLine =
    facts.kitVersion !== null
      ? `  ok    kit on PATH: ${facts.kitVersion}`
      : `  FAIL  kit not usable: ${facts.kitError ?? 'no version reported'}`
  const profileLine = facts.profilePresent
    ? '  ok    .ai-kit/project.yml present'
    : '  FAIL  .ai-kit/project.yml missing'
  return [
    'kit-bridge doctor',
    kitLine,
    profileLine,
    ...fetchLines(facts),
    `  note  changed files: ${facts.changedFiles}`,
    `  verdict: ${facts.verdict.verdict} — ${facts.verdict.reason}`,
  ]
}
