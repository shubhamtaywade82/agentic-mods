// What a mod that only watches does beside the event it watches. The event goes through untouched
// whatever happens here: a failure is noted and dropped.

import { redact } from './log'

/** Runs `work`; when it fails, tells `note` why and answers undefined. It never rejects. */
export async function aside<T>(
  work: () => T | Promise<T>,
  note: (text: string) => void,
): Promise<T | undefined> {
  try {
    return await work()
  } catch (error) {
    try {
      note(redact(`drawing failed: ${String(error)}`))
    } catch {
      // Nowhere left to say it.
    }
    return undefined
  }
}
