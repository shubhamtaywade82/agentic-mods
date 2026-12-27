/** What a hook's `.catch` adds to a call that went on without the hook's check. */

type Settled = { deny?: unknown; isError?: boolean; context?: readonly string[] }

/** The result with the note on it. A refused or errored call changed nothing, so it gets none. */
export function noteUnchecked<R extends Settled>(ran: R, note: string): R {
  if (ran.deny !== undefined || ran.isError === true) return ran
  return { ...ran, context: [...(ran.context ?? []), note] }
}
