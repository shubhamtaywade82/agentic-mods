// The kit context bridge (roadmap Phase 3). Parses `kit context --json` strictly, builds the
// argv that requests it, and decides whether a required constitution may pass. Pure: no process
// or file access, so every decision is testable offline. Consumers call the kit through the
// engine's process hook; this module only shapes and judges the result.

import type { ParseResult } from './kit-bridge.js'

export const KIT_CONTEXT_SCHEMA_VERSION = 1

export type KitGate = 'passed' | 'failed' | 'blocked' | null

export type KitContextRule = {
  id: string
  title: string
  statement: string
  status: string
  mode: string
  matchedFiles: readonly string[]
}

export type KitContext = {
  schemaVersion: typeof KIT_CONTEXT_SCHEMA_VERSION
  project: { name: string; stacks: readonly string[] }
  constitution: { present: boolean; required: boolean; ruleCount: number; gate: KitGate }
  files: readonly string[]
  rules: readonly KitContextRule[]
  patterns: readonly { id: string; name: string; problem: string }[]
  decisions: readonly { id: string; title: string; path: string }[]
  verification: null | { runId: string; status: string; recordedAt: string }
  notes: readonly string[]
}

/** The verdict a consumer may act on. `unavailable` and `failing` never count as a pass. */
export type PolicyVerdict =
  | { verdict: 'pass'; reason: string }
  | { verdict: 'not-required'; reason: string }
  | { verdict: 'failing'; reason: string }
  | { verdict: 'unavailable'; reason: string }

export const KIT_CONTEXT_INSTALL_HINT =
  'the Agentic SDLC Kit is not installed or not on PATH. Install it with `npm install -g @agentic-sdlc-kit/cli`, then try again.'

const MAX_FILES = 500
// No leading '-': a path must never read as a flag. Control characters and commas are excluded.
// Control characters are rejected by code point, not by a regex escape, which lint flags.
const SAFE_PATH = /^[A-Za-z0-9._@+/][^,]*$/

function hasControlCharacter(path: string): boolean {
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function strings(value: unknown): readonly string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? [...value] : null
}

/** A repository-relative path a rule may match. Rejects traversal, absolute paths and separators the argv cannot carry. */
export function isSafeRepoPath(path: string): boolean {
  if (!SAFE_PATH.test(path) || hasControlCharacter(path)) return false
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\\')) return false
  return !path.split('/').some((segment) => segment === '..')
}

/** Changed files from `git` output, limited to safe repository paths. Order-stable and deduplicated. */
export function parseChangedFiles(text: string): string[] {
  const seen = new Set<string>()
  for (const raw of text.split('\n')) {
    const path = raw.trim()
    if (path.length > 0 && isSafeRepoPath(path)) seen.add(path)
    if (seen.size >= MAX_FILES) break
  }
  return [...seen].sort()
}

/** The argv that asks the kit for context. Files are one comma-joined value, never shell text. */
export function kitContextArgv(files: readonly string[]): string[] {
  const argv = ['kit', 'context', '--json']
  const safe = files.filter(isSafeRepoPath).slice(0, MAX_FILES)
  if (safe.length > 0) argv.push('--files', safe.join(','))
  return argv
}

/** The git commands that list files changed in this checkout. Read-only. */
export const CHANGED_FILES_ARGVS: readonly (readonly string[])[] = [
  ['git', 'diff', '--name-only', 'HEAD'],
  ['git', 'ls-files', '--others', '--exclude-standard'],
]

function parseRule(value: unknown): KitContextRule | null {
  if (!isRecord(value)) return null
  const matched = strings(value['matchedFiles'])
  if (
    typeof value['id'] !== 'string' ||
    typeof value['title'] !== 'string' ||
    typeof value['statement'] !== 'string' ||
    typeof value['status'] !== 'string' ||
    typeof value['mode'] !== 'string' ||
    matched === null
  ) {
    return null
  }
  return {
    id: value['id'],
    title: value['title'],
    statement: value['statement'],
    status: value['status'],
    mode: value['mode'],
    matchedFiles: matched,
  }
}

function recordsWith(value: unknown, keys: readonly string[]): Record<string, string>[] | null {
  if (!Array.isArray(value)) return null
  const out: Record<string, string>[] = []
  for (const item of value) {
    if (!isRecord(item) || !keys.every((k) => typeof item[k] === 'string')) return null
    out.push(Object.fromEntries(keys.map((k) => [k, item[k] as string])))
  }
  return out
}

function parseVerification(value: unknown): KitContext['verification'] | undefined {
  if (value === null) return null
  if (!isRecord(value) || typeof value['runId'] !== 'string' || typeof value['status'] !== 'string' || typeof value['recordedAt'] !== 'string') {
    return undefined
  }
  return { runId: value['runId'], status: value['status'], recordedAt: value['recordedAt'] }
}

function parseGate(value: unknown): KitGate | undefined {
  if (value === null) return null
  return value === 'passed' || value === 'failed' || value === 'blocked' ? value : undefined
}

/** Parses `kit context --json`. Any deviation from schema v1 is an error, never a partial context. */
export function parseKitContext(text: string): ParseResult<KitContext> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'kit context did not print JSON' }
  }
  if (!isRecord(raw) || raw['schemaVersion'] !== KIT_CONTEXT_SCHEMA_VERSION) {
    return { ok: false, error: `kit context payload is not schema v${KIT_CONTEXT_SCHEMA_VERSION}` }
  }
  const project = isRecord(raw['project']) ? raw['project'] : null
  const constitution = isRecord(raw['constitution']) ? raw['constitution'] : null
  const files = strings(raw['files'])
  const notes = strings(raw['notes'])
  const rules = Array.isArray(raw['rules']) ? raw['rules'].map(parseRule) : null
  const gate = constitution ? parseGate(constitution['gate']) : undefined
  const patterns = recordsWith(raw['patterns'], ['id', 'name', 'problem'])
  const decisions = recordsWith(raw['decisions'], ['id', 'title', 'path'])
  const verification = parseVerification(raw['verification'])
  if (
    project === null || typeof project['name'] !== 'string' || strings(project['stacks']) === null ||
    constitution === null || typeof constitution['present'] !== 'boolean' ||
    typeof constitution['required'] !== 'boolean' || typeof constitution['ruleCount'] !== 'number' ||
    gate === undefined || files === null || notes === null || rules === null || rules.some((r) => r === null) ||
    patterns === null || decisions === null || verification === undefined
  ) {
    return { ok: false, error: 'kit context payload has a missing or mistyped field' }
  }
  return {
    ok: true,
    value: {
      schemaVersion: KIT_CONTEXT_SCHEMA_VERSION,
      project: { name: project['name'] as string, stacks: strings(project['stacks']) ?? [] },
      constitution: {
        present: constitution['present'] as boolean,
        required: constitution['required'] as boolean,
        ruleCount: constitution['ruleCount'] as number,
        gate,
      },
      files,
      rules: rules.filter((r): r is KitContextRule => r !== null),
      patterns: patterns as unknown as KitContext["patterns"],
      decisions: decisions as unknown as KitContext["decisions"],
      verification,
      notes,
    },
  }
}

/**
 * Whether a consumer may treat the constitution as passing. Fail closed: when the project
 * requires a constitution, anything but a passing gate is a failure to report. A missing,
 * unreadable or unevaluated gate is `unavailable`, never a pass.
 */
export function policyVerdict(context: KitContext | null, fetchError: string | null): PolicyVerdict {
  if (context === null) {
    return { verdict: 'unavailable', reason: fetchError ?? 'no kit context has been fetched yet' }
  }
  const { constitution } = context
  if (!constitution.required) {
    return { verdict: 'not-required', reason: constitution.present ? 'constitution is advisory here' : 'no constitution' }
  }
  if (!constitution.present) return { verdict: 'unavailable', reason: 'project requires a constitution but none exists' }
  if (constitution.gate === 'passed') return { verdict: 'pass', reason: `${constitution.ruleCount} rule(s) pass` }
  if (constitution.gate === 'failed') return { verdict: 'failing', reason: 'a blocking rule has new violations' }
  if (constitution.gate === 'blocked') return { verdict: 'unavailable', reason: 'a blocking rule could not be evaluated' }
  return { verdict: 'unavailable', reason: 'the constitution gate was not evaluated for these files' }
}

/**
 * Whether .ai-kit/project.yml requires a constitution, read without the kit: a top-level
 * `constitution:` mapping whose indented `required:` is `true`. Used only when the kit cannot
 * answer, so a required project still fails closed when its tool is missing.
 */
export function profileRequiresConstitution(profileText: string): boolean {
  let inSection = false
  for (const raw of profileText.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').replace(/\s+$/, '')
    if (line.length === 0) continue
    if (!/^\s/.test(line)) {
      inSection = line === 'constitution:'
      continue
    }
    if (inSection && /^\s+required:\s*true$/.test(line)) return true
  }
  return false
}

/**
 * The verdict a consumer acts on when the kit may not have answered. A required project with no
 * context is unavailable; an advisory one is not-required, even with no kit installed.
 */
export function kitVerdictFor(
  context: KitContext | null,
  error: string | null,
  requiredHint: boolean,
): PolicyVerdict {
  if (context === null && !requiredHint) {
    return { verdict: 'not-required', reason: error ?? 'no constitution is required by this project' }
  }
  return policyVerdict(context, error)
}
