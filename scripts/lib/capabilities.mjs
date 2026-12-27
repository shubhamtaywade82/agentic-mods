// What a mod can do, read from the bundle users install, and how a manifest must say it.
//
// The mods API is always called in full (`$.ns.method`) and event names are string literals (the
// repository validator enforces both), so the built hooks module can be read as text.

export const STATE_WRITES = '.agentic-mods/**'

const uses = (bundle, namespace, methods) =>
  new RegExp(`\\$\\d*\\.${namespace}\\.(${methods})\\b`).test(bundle)

/** The events hooked and the kinds of access used by one built hooks module. */
export function observedCapabilities(bundle) {
  const events = [...bundle.matchAll(/(?<![.\w$])on\(\s*["']([^"']+)["']/g)].map((m) => m[1])
  return {
    hooks: [...new Set(events)].sort(),
    reads: uses(bundle, 'fs', 'read|list|stat|exists'),
    writes: uses(bundle, 'fs', 'write|remove|rename|copy'),
    executes: uses(bundle, 'process', 'run|spawn|open'),
    network: uses(bundle, 'http', 'fetch|stream') || uses(bundle, 'mcp', 'call'),
  }
}

/** The `capabilities` object a manifest should hold for what was observed. */
export function capabilitiesFor(observed) {
  return {
    filesystem: {
      read: observed.reads ? ['**'] : [],
      write: observed.writes ? [STATE_WRITES] : [],
    },
    process: { execute: observed.executes },
    network: { access: observed.network },
    hooks: observed.hooks,
  }
}

/** Where a manifest's `capabilities` disagree with what the bundle does. */
export function capabilityProblems(declared, observed) {
  const problems = []
  const hooks = [...(declared?.hooks ?? [])].sort()
  const missing = observed.hooks.filter((event) => !hooks.includes(event))
  const extra = hooks.filter((event) => !observed.hooks.includes(event))
  if (missing.length > 0) problems.push(`hooks not declared: ${missing.join(', ')}`)
  if (extra.length > 0) problems.push(`hooks declared but absent: ${extra.join(', ')}`)
  const flags = [
    ['filesystem.read', (declared?.filesystem?.read?.length ?? 0) > 0, observed.reads],
    ['filesystem.write', (declared?.filesystem?.write?.length ?? 0) > 0, observed.writes],
    ['process.execute', declared?.process?.execute === true, observed.executes],
    ['network.access', declared?.network?.access === true, observed.network],
  ]
  for (const [name, said, does] of flags) {
    if (said !== does) problems.push(`${name}: manifest says ${said}, the bundle says ${does}`)
  }
  const outside = (declared?.filesystem?.write ?? []).filter((glob) => glob !== STATE_WRITES)
  if (outside.length > 0) problems.push(`filesystem.write outside ${STATE_WRITES}: ${outside}`)
  return problems
}
