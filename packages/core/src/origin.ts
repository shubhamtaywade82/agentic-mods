// Who ran a command. Some commands loosen a gate or settle a record, and those are the person's.

/**
 * Why `command` is refused from this origin, or null. Only a command the person typed here
 * (`composer`) or sent over the bridge passes: not another mod, the SDK or a scheduled run.
 */
export function personOnly(origin: { kind: string } | undefined, command: string): string | null {
  if (origin?.kind === 'composer' || origin?.kind === 'bridge') return null
  return `${command}: only you can run this, because it loosens a gate or settles a record. Type it yourself.`
}
