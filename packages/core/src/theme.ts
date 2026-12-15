// packages/core/src/theme.ts
//
// SPEC T5.2 — single theme owner.
//
// `$.theme.set` has no stack: the last writer wins. Concurrent mod calls
// must be coordinated through one owner so they never overwrite each other.
// The owner serializes sets under a monotonic version counter and never
// lets a stale (out-of-order) set clobber a newer one.

export type ThemeAttributes = Readonly<Record<string, unknown>>

export interface ThemeOwnerState {
  readonly version: number
  readonly current: ThemeAttributes | null
}

export type ThemeSetResult =
  | { readonly ok: true; readonly version: number; readonly current: ThemeAttributes }
  | { readonly ok: false; readonly reason: 'stale' | 'invalid' }

/** Stub: replaced by the real owner in the green step. */
export function createThemeOwner(): {
  get: () => ThemeOwnerState
  set: (attributes: ThemeAttributes, requestedVersion?: number) => ThemeSetResult
} {
  let version = 0
  let current: ThemeAttributes | null = null
  return {
    get: () => ({ version, current }),
    set: (attributes, requestedVersion) => {
      if (Object.keys(attributes).length === 0) return { ok: false, reason: 'invalid' }
      if (requestedVersion !== undefined && requestedVersion !== version + 1) {
        return { ok: false, reason: 'stale' }
      }
      version += 1
      current = attributes
      return { ok: true, version, current: attributes }
    },
  }
}
