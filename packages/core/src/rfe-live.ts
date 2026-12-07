// The live Rails Flow Explorer search the pane runs through the kit's `kit code search` command. Pure:
// the mod runs the process and passes its exit code and stdout here. Parsing is strict. Output that is
// not the kit's documented shape is refused with a reason, never shown as if it were a result.

import type { ParseResult } from './kit-bridge'

export type LiveMatch = { id: string; kind: string; label: string; file?: string; matchedBy?: string }

export type LiveSearch = {
  query: string
  revision: string
  dirty: boolean
  stale: boolean
  notes: string[]
  matches: LiveMatch[]
}

/**
 * `disabled`, `unavailable` and `refused` come from the kit with a reason. `unsupported` means the installed kit
 * predates `kit code`. `failed` is anything else.
 */
export type LiveOutcome =
  | { status: 'ok'; search: LiveSearch }
  | { status: 'disabled' | 'unavailable' | 'refused' | 'unsupported' | 'failed'; message: string }

/** What an older kit prints for a command it does not have: the name is the only stable signal. */
const KIT_WITHOUT_CODE = /kit: unknown command 'code'/

const UNSUPPORTED_MESSAGE =
  'the installed Agentic SDLC Kit has no `kit code` command. Update it with: npm install -g @agentic-sdlc-kit/cli'

/** The argv the mod runs. The query travels as one JSON value, so no shell quoting is involved. */
export function kitCodeSearchArgv(query: string, projectDir: string): string[] {
  return ['kit', 'code', 'search', '--args', JSON.stringify({ query }), '--project', projectDir]
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((item) => typeof item === 'string')

function parseMatch(v: unknown): ParseResult<LiveMatch> {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.kind !== 'string' || typeof v.label !== 'string') {
    return { ok: false, error: 'a match lacks id, kind or label' }
  }
  if (v.file !== undefined && typeof v.file !== 'string') return { ok: false, error: 'a match has a non-text file' }
  if (v.matchedBy !== undefined && typeof v.matchedBy !== 'string') {
    return { ok: false, error: 'a match has a non-text matchedBy' }
  }
  const match: LiveMatch = { id: v.id, kind: v.kind, label: v.label }
  if (typeof v.file === 'string') match.file = v.file
  if (typeof v.matchedBy === 'string') match.matchedBy = v.matchedBy
  return { ok: true, value: match }
}

function parseMatches(v: unknown): ParseResult<LiveMatch[]> {
  if (!Array.isArray(v)) return { ok: false, error: 'matches is not a list' }
  const out: LiveMatch[] = []
  for (const item of v) {
    const parsed = parseMatch(item)
    if (!parsed.ok) return parsed
    out.push(parsed.value)
  }
  return { ok: true, value: out }
}

// The kit's search result body: provenance (where the answer came from), notes, and matches.
function parseSearchBody(query: string, body: unknown): ParseResult<LiveSearch> {
  if (!isRecord(body) || !isRecord(body.provenance)) return { ok: false, error: 'the search result has no provenance' }
  const p = body.provenance
  if (typeof p.revision !== 'string' || typeof p.dirty !== 'boolean' || typeof p.stale !== 'boolean') {
    return { ok: false, error: 'the provenance lacks revision, dirty or stale' }
  }
  if (!isStringArray(body.notes)) return { ok: false, error: 'the search notes are not a list of text' }
  const matches = parseMatches(body.matches)
  if (!matches.ok) return matches
  return {
    ok: true,
    value: { query, revision: p.revision, dirty: p.dirty, stale: p.stale, notes: body.notes, matches: matches.value },
  }
}

function failed(message: string): LiveOutcome {
  return { status: 'failed', message }
}

function envelopeOutcome(query: string, env: Record<string, unknown>): LiveOutcome {
  if (typeof env.status !== 'string') return failed('the kit answered without a status')
  if (env.status === 'ok') {
    const parsed = parseSearchBody(query, env.result)
    return parsed.ok ? { status: 'ok', search: parsed.value } : failed(parsed.error)
  }
  if (env.status === 'disabled' || env.status === 'unavailable' || env.status === 'refused') {
    return { status: env.status, message: typeof env.reason === 'string' ? env.reason : env.status }
  }
  return failed(`unknown status: ${env.status}`)
}

/**
 * Reads `kit code search` output. Exit code and stdout decide the result. Stderr is never shown as a result; it is
 * read only to recognise a kit that has no `kit code` command.
 */
export function parseKitCodeSearch(query: string, exitCode: number, stdout: string, stderr = ''): LiveOutcome {
  if (exitCode !== 0 && KIT_WITHOUT_CODE.test(stderr)) return { status: 'unsupported', message: UNSUPPORTED_MESSAGE }
  let doc: unknown
  try {
    doc = JSON.parse(stdout)
  } catch {
    return failed(exitCode === 0 ? 'the kit did not print JSON' : `kit code exited ${exitCode}`)
  }
  if (!isRecord(doc)) return failed('the kit printed a value that is not an object')
  if (doc.ok === false) return failed(typeof doc.error === 'string' ? doc.error : 'the tool failed')
  if (doc.ok !== true || !isRecord(doc.result)) return failed('the kit printed an unexpected shape')
  return envelopeOutcome(query, doc.result)
}
