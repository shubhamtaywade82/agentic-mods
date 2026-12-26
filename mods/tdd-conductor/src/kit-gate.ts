// Where tdd-conductor gets its strictness and "governed run active" (Kit ADR-0052, UEO-G2).
// With a Kit that ships `kit tdd-gate status` the Kit answers and a repository file can only tighten
// the gate. A capable Kit that fails to answer blocks production writes: there is no looser source to
// fall back to. The same holds when `kit --version` stops answering while a Kit run is active or
// after the Kit set lockdown. Otherwise, with no Kit of that version, the local read below applies.

import type { EngineInterface } from 'claude-code'

import {
  checkKitVersion,
  featureRunIsActive,
  featureRunsDirFor,
  hostStrictnessOf,
  KIT_TDD_GATE_MIN_VERSION,
  kitStateRootArgv,
  kitTddGateArgv,
  kitVersionArgv,
  legacyStrictness,
  parseGateStatus,
  parseKitStateRoot,
  stateRelativePath,
  type KitTddStrictness,
  type KitVersionCheck,
} from '@agentic-mods/core'

export type Gate =
  | {
      kind: 'kit' | 'legacy'
      strictness: KitTddStrictness
      governedRunActive: boolean
      source: string
      ignored: string[]
    }
  | { kind: 'failing'; reason: string }

const GATE_TTL_MS = 60_000
const MAX_RUN_FILES = 20

async function tddJsonStrictness($: EngineInterface): Promise<unknown> {
  try {
    return (JSON.parse(await $.fs.read(stateRelativePath('tdd.json'))) as { strictness?: unknown })
      .strictness
  } catch {
    return undefined
  }
}

/** Whether a Kit feature or fix run has an unfinished task, read from the Kit's state directory. */
async function legacyGovernedRunActive($: EngineInterface): Promise<boolean> {
  let answer = null
  try {
    const res = await $.process.run(kitStateRootArgv(), { timeoutMs: 5000 })
    const parsed = parseKitStateRoot(res.exitCode, res.stdout ?? '')
    if (parsed.ok) answer = parsed.value
  } catch {
    // no kit on PATH: the repository-local default is read below
  }
  const dir = featureRunsDirFor(answer)
  try {
    const files = (await $.fs.list(dir)).filter(
      (e) => e.kind === 'file' && e.name.endsWith('.json'),
    )
    for (const file of files.slice(0, MAX_RUN_FILES)) {
      if (featureRunIsActive(await $.fs.read(`${dir}/${file.name}`).catch(() => '?'))) return true
    }
  } catch {
    // no run directory: no governed run
  }
  return false
}

async function kitGateSupport($: EngineInterface): Promise<KitVersionCheck['status']> {
  try {
    const res = await $.process.run(kitVersionArgv(), { timeoutMs: 5000 })
    return checkKitVersion(res.exitCode, res.stdout ?? '', KIT_TDD_GATE_MIN_VERSION, 'kit tdd-gate')
      .status
  } catch {
    return 'unavailable'
  }
}

async function resolveGate($: EngineInterface): Promise<Gate> {
  const configured = await tddJsonStrictness($)
  const support = await kitGateSupport($)
  if (support !== 'ok') {
    const governedRunActive = await legacyGovernedRunActive($)
    // A Kit that does not answer must not loosen the gate it was holding.
    const held =
      support !== 'unavailable'
        ? null
        : (await $.store.get('kitLockdown')) === true
          ? 'after the Kit set lockdown'
          : governedRunActive
            ? 'while a Kit run is active'
            : null
    if (held !== null) {
      return {
        kind: 'failing',
        reason: `kit --version did not answer ${held}. Reinstall it with npm install -g @agentic-sdlc-kit/cli`,
      }
    }
    return {
      kind: 'legacy',
      strictness: legacyStrictness(configured),
      governedRunActive,
      source: configured === 'lockdown' ? 'tdd.json' : 'default',
      ignored: [],
    }
  }
  try {
    const argv = kitTddGateArgv(hostStrictnessOf(configured))
    const res = await $.process.run(argv, { timeoutMs: 10_000 })
    const status = parseGateStatus(res.exitCode, res.stdout ?? '')
    if (!status.ok) return { kind: 'failing', reason: status.reason }
    await $.store.set('kitLockdown', status.mode === 'lockdown')
    return {
      kind: 'kit',
      strictness: status.mode,
      governedRunActive: status.governedRunActive,
      source: status.source,
      ignored: status.ignored,
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error'
    return { kind: 'failing', reason: `could not run kit tdd-gate status: ${detail}` }
  }
}

/** The gate answer, cached for a minute; a failure is cached too so a broken Kit is not re-run per write. */
export async function gateOf($: EngineInterface): Promise<Gate> {
  const now = await $.clock.now()
  const cached = (await $.store.get('kitGate')) as { at: number; gate: Gate } | undefined
  if (cached !== undefined && now - cached.at < GATE_TTL_MS) return cached.gate
  const gate = await resolveGate($)
  await $.store.set('kitGate', { at: now, gate })
  return gate
}

export function blockedMessage(reason: string): string {
  return `tdd-conductor: production writes are blocked because \`kit tdd-gate status\` failed: ${reason}. Run \`kit tdd-gate status\` to see why, and fix the Kit setup.`
}

/** The `/tdd-cycle status` lines about where the gate comes from. */
export function gateLines(gate: Gate): string[] {
  const deprecated =
    '.agentic-mods/tdd.json strictness is deprecated: the Kit decides, and tdd.json may only tighten it. It is removed after one release.'
  if (gate.kind === 'failing') {
    return [`Gate: BLOCKED, kit tdd-gate status failed: ${gate.reason}`, deprecated]
  }
  const path =
    gate.kind === 'kit' ? 'Kit gate (kit tdd-gate status)' : `legacy (no Kit ${KIT_TDD_GATE_MIN_VERSION} or later found)`
  const lines = [`Gate: ${path}`, `Strictness: ${gate.strictness} (source: ${gate.source})`]
  if (gate.ignored.length > 0) lines.push(`Ignored requests: ${gate.ignored.join('; ')}`)
  return [...lines, deprecated]
}
