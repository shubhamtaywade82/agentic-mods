// packages/core/src/doctor.ts
//
// SPEC T5.5 — `/nemesis doctor` diagnostics.
//
// Detects failed/skipped hooks and version mismatches. The doctor takes a
// runtime snapshot (hook states + observed vs expected versions) and reports
// a list of findings. It never silently passes: an empty finding list means
// everything it checked passed.

export type HookState = {
  readonly name: string
  readonly status: 'passed' | 'failed' | 'skipped'
  readonly reason?: string
}

export type VersionCheck = {
  readonly component: string
  readonly observed: string
  readonly expected: string
}

export type DoctorFinding = {
  readonly severity: 'error' | 'warning'
  readonly code: string
  readonly message: string
}

export interface DoctorReport {
  readonly ok: boolean
  readonly findings: readonly DoctorFinding[]
}

export function runDoctor(
  hooks: readonly HookState[],
  versions: readonly VersionCheck[],
): DoctorReport {
  const findings: DoctorFinding[] = []
  for (const hook of hooks) {
    if (hook.status === 'failed') {
      findings.push({
        severity: 'error',
        code: 'HOOK_FAILED',
        message: `hook ${hook.name} failed${hook.reason !== undefined ? `: ${hook.reason}` : ''}`,
      })
    } else if (hook.status === 'skipped') {
      findings.push({
        severity: 'warning',
        code: 'HOOK_SKIPPED',
        message: `hook ${hook.name} skipped${hook.reason !== undefined ? `: ${hook.reason}` : ''}`,
      })
    }
  }
  for (const version of versions) {
    if (version.observed !== version.expected) {
      findings.push({
        severity: 'error',
        code: 'VERSION_MISMATCH',
        message: `${version.component}: observed ${version.observed}, expected ${version.expected}`,
      })
    }
  }
  return { ok: findings.length === 0, findings }
}
