// Parser for `ecosystem-status/1`: the read-only snapshot `kit ecosystem status --json` prints. It says
// which components the kit reports and whether each is present. The component list is open: the kit names
// what it reports (today the kit itself, agent-memory on PATH, and the user's MCP registry), and this parser
// never assumes a fixed set. It carries
// facts, never verdicts: a component that is absent is `present: false`, and nothing here says a gate
// passed.
//
// It mirrors `EcosystemStatusSchema` (a strictObject) in the kit at 67d8b8e
// (packages/contracts/src/ecosystem/status.ts). Every object is strict: an unknown or missing key is
// refused, never ignored, so the mod never reads a field the kit did not promise.

import type { ParseResult } from './kit-bridge'

export const ECOSYSTEM_STATUS_SCHEMA_VERSION = 1

/** Component ids are open kebab-case names, not an enum: the kit never hard-codes the packs it links to. */
const COMPONENT_ID = /^[a-z][a-z0-9-]*$/
const STATUS_KEYS = ['components', 'kitVersion', 'root', 'schemaVersion'] as const
const COMPONENT_KEYS = ['detail', 'id', 'present', 'source'] as const

export type EcosystemComponent = {
  readonly id: string
  readonly present: boolean
  readonly source: string
  readonly detail: string
}

export type EcosystemStatus = {
  readonly schemaVersion: typeof ECOSYSTEM_STATUS_SCHEMA_VERSION
  readonly kitVersion: string
  readonly root: string
  readonly components: readonly EcosystemComponent[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True only when the object carries exactly these keys: no extra, no missing. `keys` must be sorted. */
function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((key, index) => key === keys[index])
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function parseComponent(raw: unknown): ParseResult<EcosystemComponent> {
  if (!isRecord(raw) || !hasExactKeys(raw, COMPONENT_KEYS)) {
    return { ok: false, error: 'ecosystem component is not the exact ecosystem-status/1 shape' }
  }
  const id = raw['id']
  if (typeof id !== 'string' || !COMPONENT_ID.test(id)) {
    return { ok: false, error: `ecosystem component id ${String(id)} is not kebab-case` }
  }
  const present = raw['present']
  if (typeof present !== 'boolean') {
    return { ok: false, error: `ecosystem component ${id} has no boolean present` }
  }
  const source = raw['source']
  const detail = raw['detail']
  if (!isNonEmptyString(source) || !isNonEmptyString(detail)) {
    return { ok: false, error: `ecosystem component ${id} has an empty source or detail` }
  }
  return { ok: true, value: { id, present, source, detail } }
}

/** Parses the output of `kit ecosystem status --json`. Any deviation from ecosystem-status/1 is an error. */
export function parseEcosystemStatus(text: string): ParseResult<EcosystemStatus> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'kit ecosystem status did not print JSON' }
  }
  if (!isRecord(raw) || !hasExactKeys(raw, STATUS_KEYS)) {
    return { ok: false, error: 'kit ecosystem status is not the exact ecosystem-status/1 shape' }
  }
  if (raw['schemaVersion'] !== ECOSYSTEM_STATUS_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `unsupported ecosystem-status schemaVersion ${String(raw['schemaVersion'])}`,
    }
  }
  const kitVersion = raw['kitVersion']
  const root = raw['root']
  if (!isNonEmptyString(kitVersion) || !isNonEmptyString(root)) {
    return { ok: false, error: 'ecosystem status has an empty kitVersion or root' }
  }
  const items = raw['components']
  if (!Array.isArray(items))
    return { ok: false, error: 'ecosystem status components is not an array' }

  const components: EcosystemComponent[] = []
  for (const item of items) {
    const parsed = parseComponent(item)
    if (!parsed.ok) return parsed
    components.push(parsed.value)
  }
  return {
    ok: true,
    value: { schemaVersion: ECOSYSTEM_STATUS_SCHEMA_VERSION, kitVersion, root, components },
  }
}
