// Which working tree an answer belongs to. The provider's own dirty hash cannot be recomputed here, so
// the pane compares what git says and file times before and after. Pure: the mod runs git.

import { parseStatusZ, type StatusEntry } from './git'

/** HEAD, the changed files git tracks, and the files it does not, each with its time. */
export type WorkTree = { head: string; tracked: string; untracked: string }

/** Written by the kit on every question, and never part of the app. */
const KIT_STATE = /^\.ai-kit\//
/** What a Rails analysis reads. An edit to a README or a stylesheet does not age an answer. */
const APP_SOURCE =
  /\.(?:rb|rake|ru|gemspec|erb|haml|slim|jbuilder|ya?ml)$|(?:^|\/)Gemfile(?:\.lock)?$/

/** The changed files `git status --porcelain=v1 -z` lists that a Rails analysis reads. */
export function changedSources(status: string): StatusEntry[] {
  return parseStatusZ(status).filter(
    (entry) => APP_SOURCE.test(entry.path) && !KIT_STATE.test(entry.path),
  )
}

/** The tree as it stands; null when git could not say, which never counts as unchanged. */
export function treeOf(
  head: string | null,
  status: string,
  times: Readonly<Record<string, number>>,
): WorkTree | null {
  if (head === null) return null
  const entries = changedSources(status)
  const lines = (isUntracked: boolean): string =>
    entries
      .filter((entry) => entry.isUntracked === isUntracked)
      .map((entry) => `${entry.index}${entry.worktree} ${entry.path} ${times[entry.path] ?? ''}`)
      .join('\n')
  return { head: head.trim(), tracked: lines(false), untracked: lines(true) }
}

export function sameTree(a: WorkTree | null, b: WorkTree | null): boolean {
  return (
    a !== null &&
    b !== null &&
    a.head === b.head &&
    a.tracked === b.tracked &&
    a.untracked === b.untracked
  )
}

export type Seen = { tree: WorkTree | null; revision: string }

/**
 * True when a file git does not track changed and the provider still names the same revision. Rails
 * Flow Explorer up to 0.7.0 hashes `git diff`, which leaves such a file's content out, so its answer
 * can be the one from before the change.
 */
export function unseenByProvider(before: Seen | null, after: Seen): boolean {
  if (before === null || before.tree === null || after.tree === null) return false
  return before.revision === after.revision && before.tree.untracked !== after.tree.untracked
}
