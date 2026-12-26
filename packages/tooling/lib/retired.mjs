/**
 * Mods this marketplace once shipped and removed. The registry generator writes each one into
 * `renames` as null, so Claude Code tells the person and drops the entry from their settings.
 * Append only: a name stays here for good, and is never given to another mod.
 */
export const RETIRED = ['cache-clock', 'next-steps', 'pulse', 'session-wrapped', 'turn-replay']
