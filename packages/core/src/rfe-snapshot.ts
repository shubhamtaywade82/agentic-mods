// The Rails Flow Explorer impact snapshot the Agentic SDLC Kit saves at
// `.ai-kit/runs/<run-id>/code-intelligence/impact-analysis.json`. Strict parsing, the newest-run
// choice, freshness against the checkout, and the two triggers that open the pane. Pure: the mod
// does the file reads. Nothing here calls a model.

import type { ParseResult } from './kit-bridge'

export const RFE_RUNS_DIR = '.ai-kit/runs'
export const RFE_SNAPSHOT_FILE = 'code-intelligence/impact-analysis.json'
/** A pane is a glance, not a report: each list is cut to this many rows. */
export const MAX_ROWS_PER_LIST = 50

export type Confidence = 'explicit' | 'inferred' | 'observed'

export type CodeSymbol = { id: string; kind: string; label: string; file?: string }
export type Caller = CodeSymbol & { confidence: Confidence }
export type DataDependency = Caller & { relation: string }

export type ImpactSnapshot = {
  provenance: {
    repository: string
    revision: string
    dirty: boolean
    generatedAt: string
    stale: boolean
  }
  changedFiles: string[]
  matchedSymbols: CodeSymbol[]
  invocationCallers: { direct: Caller[]; transitive: Caller[] }
  dataDependencies: DataDependency[]
  relatedTests: CodeSymbol[]
  unverifiedRisks: string[]
  /** Rows dropped by the per-list cut, so the pane can say the view is partial. */
  omitted: number
}

const CONFIDENCES: readonly string[] = ['explicit', 'inferred', 'observed']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? [...value] : null
}

function symbolOf(value: unknown): CodeSymbol | null {
  if (!isRecord(value) || !text(value.id) || !text(value.kind) || !text(value.label)) return null
  return {
    id: value.id,
    kind: value.kind,
    label: value.label,
    ...(typeof value.file === 'string' ? { file: value.file } : {}),
  }
}

function callerOf(value: unknown): Caller | null {
  const base = symbolOf(value)
  const confidence = isRecord(value) ? value.confidence : undefined
  if (base === null || typeof confidence !== 'string' || !CONFIDENCES.includes(confidence))
    return null
  return { ...base, confidence: confidence as Confidence }
}

function dependencyOf(value: unknown): DataDependency | null {
  const base = callerOf(value)
  const relation = isRecord(value) ? value.relation : undefined
  return base !== null && text(relation) ? { ...base, relation } : null
}

/** Every element must parse; one bad row refuses the list rather than showing a partial truth. */
function listOf<T>(value: unknown, one: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null
  const items = value.map(one)
  return items.every((item) => item !== null) ? (items as T[]) : null
}

function provenanceOf(value: unknown): ImpactSnapshot['provenance'] | null {
  if (!isRecord(value)) return null
  const { repository, revision, generatedAt, dirty, stale } = value
  if (!text(repository) || !text(revision) || !text(generatedAt)) return null
  if (typeof dirty !== 'boolean' || typeof stale !== 'boolean') return null
  return { repository, revision, generatedAt, dirty, stale }
}

function cut<T>(rows: T[]): { rows: T[]; dropped: number } {
  return {
    rows: rows.slice(0, MAX_ROWS_PER_LIST),
    dropped: Math.max(0, rows.length - MAX_ROWS_PER_LIST),
  }
}

/** Parses the kit's TypedImpactAnalysis strictly; a payload that does not fit is refused, not repaired. */
export function parseImpactSnapshot(input: string): ParseResult<ImpactSnapshot> {
  let raw: unknown
  try {
    raw = JSON.parse(input)
  } catch {
    return { ok: false, error: 'the impact snapshot is not valid JSON' }
  }
  return impactOf(raw)
}

/** The same check for an impact that is already parsed JSON, such as the body of a live answer. */
export function impactOf(raw: unknown): ParseResult<ImpactSnapshot> {
  if (!isRecord(raw) || !isRecord(raw.invocationCallers)) {
    return { ok: false, error: 'the impact snapshot is missing its required sections' }
  }
  const provenance = provenanceOf(raw.provenance)
  const changedFiles = strings(raw.changedFiles)
  const matched = listOf(raw.matchedSymbols, symbolOf)
  const direct = listOf(raw.invocationCallers.direct, callerOf)
  const transitive = listOf(raw.invocationCallers.transitive, callerOf)
  const data = listOf(raw.dataDependencies, dependencyOf)
  const tests = listOf(raw.relatedTests, symbolOf)
  const risks = strings(raw.unverifiedRisks)
  if (
    !provenance ||
    !changedFiles ||
    !matched ||
    !direct ||
    !transitive ||
    !data ||
    !tests ||
    !risks
  ) {
    return { ok: false, error: 'the impact snapshot does not match the kit schema' }
  }
  const [m, d, t, dep, tst] = [cut(matched), cut(direct), cut(transitive), cut(data), cut(tests)]
  const dropped = m.dropped + d.dropped + t.dropped + dep.dropped + tst.dropped
  return {
    ok: true,
    value: {
      provenance,
      changedFiles: changedFiles.slice(0, MAX_ROWS_PER_LIST),
      matchedSymbols: m.rows,
      invocationCallers: { direct: d.rows, transitive: t.rows },
      dataDependencies: dep.rows,
      relatedTests: tst.rows,
      unverifiedRisks: risks.slice(0, MAX_ROWS_PER_LIST),
      omitted: dropped + Math.max(0, changedFiles.length - MAX_ROWS_PER_LIST),
    },
  }
}

/** The snapshot generated last across runs; null when there is none. */
export function newestSnapshot<T extends { snapshot: ImpactSnapshot }>(
  runs: readonly T[],
): T | null {
  let best: T | null = null
  for (const run of runs) {
    if (
      best === null ||
      run.snapshot.provenance.generatedAt > best.snapshot.provenance.generatedAt
    ) {
      best = run
    }
  }
  return best
}

export type Freshness = { state: 'current' | 'changed' | 'stale' | 'unknown'; reason: string }

/** What the checkout looks like now: its HEAD commit (null if unreadable) and the files edited since. */
export type Checkout = { commit: string | null; editedSince: readonly string[] }

/** The changed files whose modification time is later than the snapshot's generation time. */
export function editedAfterSnapshot(
  snapshot: ImpactSnapshot,
  mtimesMs: Readonly<Record<string, number>>,
): string[] {
  const builtAt = Date.parse(snapshot.provenance.generatedAt)
  if (Number.isNaN(builtAt)) return []
  return snapshot.changedFiles.filter((file) => (mtimesMs[file] ?? 0) > builtAt)
}

function baseCommit(revision: string): string {
  return revision.replace(/\+dirty\..*$/, '')
}

/**
 * Whether the snapshot still describes this checkout. `stale` is the provider's own flag (its
 * graph disagreed with the revision the kit expected). `changed` means HEAD moved or a file the
 * snapshot covers was edited after it. `unknown` when HEAD could not be read: never a pass.
 * RFE's dirty-tree hash cannot be recomputed here, so edits are judged by file time instead.
 */
export function snapshotFreshness(snapshot: ImpactSnapshot, checkout: Checkout): Freshness {
  const { revision, stale } = snapshot.provenance
  if (stale)
    return {
      state: 'stale',
      reason: 'the provider reported this graph as stale for the expected revision',
    }
  if (checkout.commit === null)
    return { state: 'unknown', reason: 'the checkout revision could not be read' }
  const built = baseCommit(revision)
  if (!checkout.commit.startsWith(built) && !built.startsWith(checkout.commit)) {
    return {
      state: 'changed',
      reason: `built from ${built}; HEAD is now ${checkout.commit.slice(0, built.length)}`,
    }
  }
  if (checkout.editedSince.length > 0) {
    const shown = checkout.editedSince.slice(0, 3).join(', ')
    return { state: 'changed', reason: `edited after the snapshot: ${shown}` }
  }
  return { state: 'current', reason: `built from ${revision}` }
}

/**
 * True when `.ai-kit/project.yml` selects the Rails Flow Explorer provider: an indented
 * `provider: rails-flow-explorer` inside a top-level `codeIntelligence:` section.
 */
export function profileEnablesRfe(profileText: string): boolean {
  let inSection = false
  for (const raw of profileText.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').replace(/\s+$/, '')
    if (line.length === 0) continue
    if (!/^\s/.test(line)) {
      inSection = line === 'codeIntelligence:'
      continue
    }
    if (inSection && /^\s+provider:\s*rails-flow-explorer$/.test(line)) return true
  }
  return false
}

const RFE_TOOLS = [
  'rfe_list_repositories',
  'rfe_search_feature',
  'rfe_get_feature_graph',
  'rfe_get_symbol',
  'rfe_get_source',
  'rfe_find_path',
  'rfe_impact_analysis',
  'rfe_explain_edge',
  'rfe_get_changed_impact',
  'rfe_refresh_graph',
]

// The kit's code-intelligence tools that answer from rfe-mcp. A host reaches rfe-mcp through the kit's broker, so a
// Kit-mediated call carries these names, not rfe_*. kit_code_health is left out: it returns no feature answer.
const KIT_CODE_TOOLS = [
  'kit_code_search',
  'kit_code_graph',
  'kit_code_symbol',
  'kit_code_source',
  'kit_code_path',
  'kit_code_impact',
  'kit_code_changed_impact',
  'kit_code_explain',
  'kit_code_context',
]

/** An MCP call to rfe-mcp, directly or through the kit's broker, whatever the server was named in the host's config. */
export function isRfeToolCall(tool: string): boolean {
  if (!tool.startsWith('mcp__')) return false
  const name = tool.slice(tool.lastIndexOf('__') + 2)
  return RFE_TOOLS.includes(name) || KIT_CODE_TOOLS.includes(name)
}

/** The one mutating RFE tool: it refreshes the on-disk graph cache (a filesystem write). */
export function isRfeRefreshCall(tool: string): boolean {
  if (!tool.startsWith('mcp__')) return false
  const name = tool.slice(tool.lastIndexOf('__') + 2)
  return name === 'rfe_refresh_graph'
}

export type RfeMode = 'auto' | 'manual' | 'off'

/** `/rfe auto|manual|off`: empty means auto (the default); anything else is refused, not guessed. */
export function parseRfeMode(input: string | undefined): RfeMode | null {
  const word = (input ?? '').trim().toLowerCase()
  if (word === '') return 'auto'
  return word === 'auto' || word === 'manual' || word === 'off' ? word : null
}
