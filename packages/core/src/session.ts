/* Pure session arithmetic. Inputs come from engine events; nothing here reads the engine. */

export type Level = 'ok' | 'warn' | 'critical'

export function levelOf(percent: number, warnAt: number, criticalAt: number): Level {
  if (percent >= criticalAt) return 'critical'
  if (percent >= warnAt) return 'warn'
  return 'ok'
}

export function formatPercent(percent: number): string {
  return `${Math.round(percent * 10) / 10}%`
}

export function formatUsd(usd: number): string {
  return `$${usd.toFixed(2)}`
}

export function formatDuration(ms: number): string {
  if (ms < 0) return '0s'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes < 60) return `${minutes}m ${rest}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

export type CacheUsage = {
  ephemeral_5m_input_tokens?: number | undefined
  ephemeral_1h_input_tokens?: number | undefined
}

/**
 * The prompt cache's lifetime for the last turn. A write made for one hour is kept for one
 * hour. Otherwise the five-minute lifetime applies, or the configured TTL when it is known.
 */
export function cacheTtlMs(usage: CacheUsage | undefined, configuredSeconds: number): number {
  if (usage !== undefined && (usage.ephemeral_1h_input_tokens ?? 0) > 0) return 60 * 60 * 1000
  return configuredSeconds * 1000
}

export type CacheState = {
  remainingMs: number
  isExpired: boolean
}

export function cacheState(lastWriteAt: number, ttlMs: number, now: number): CacheState {
  const remainingMs = lastWriteAt + ttlMs - now
  return { remainingMs: Math.max(0, remainingMs), isExpired: remainingMs <= 0 }
}

export function rateLevel(percentUsed: number, warnAt: number): Level {
  if (percentUsed >= 100) return 'critical'
  return percentUsed >= warnAt ? 'warn' : 'ok'
}

/** Per-request usage as the engine reports it on a `turn.step` result. */
export type EngineTurnUsage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  model: string
}

/** Normalized captured usage (T4.5m): what the kit telemetry sink receives. */
export type CapturedUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  model: string
}

export type UsageTotals = {
  reportedSteps: number
  unreportedSteps: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  byModel: Readonly<Record<string, number>>
}

function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * Captures one step's reported usage (T4.5m). Absent or malformed usage
 * stays unreported (null): estimates never become facts.
 */
export function captureTurnStepUsage(
  usage: EngineTurnUsage | null | undefined,
): CapturedUsage | null {
  if (usage === null || usage === undefined) return null
  const counts = [
    usage.input_tokens,
    usage.output_tokens,
    usage.cache_read_input_tokens,
    usage.cache_creation_input_tokens,
  ]
  if (!counts.every(isTokenCount)) return null
  if (typeof usage.model !== 'string' || usage.model === '') return null
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens,
    cacheCreationTokens: usage.cache_creation_input_tokens,
    model: usage.model,
  }
}

/** Totals over captured steps; unreported steps are counted, not dropped. */
export function summarizeTurnUsage(
  records: readonly (CapturedUsage | null)[],
): UsageTotals {
  const totals: UsageTotals = {
    reportedSteps: 0,
    unreportedSteps: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    byModel: {},
  }
  const byModel: Record<string, number> = {}
  for (const record of records) {
    if (record === null) {
      totals.unreportedSteps += 1
      continue
    }
    totals.reportedSteps += 1
    totals.inputTokens += record.inputTokens
    totals.outputTokens += record.outputTokens
    totals.cacheReadTokens += record.cacheReadTokens
    totals.cacheCreationTokens += record.cacheCreationTokens
    byModel[record.model] = (byModel[record.model] ?? 0) + 1
  }
  return { ...totals, byModel }
}
