// What a mod may do beyond its grant is the person's to list, in their own Claude settings or in
// managed policy. A repository's files cannot add to it.

export type Allowances = {
  allowHosts: string[]
  allowProcesses: string[]
  allowEnv: string[]
  allowSockets: string[]
}

export const ALLOWANCE_KEYS = ['allowHosts', 'allowProcesses', 'allowEnv', 'allowSockets'] as const

/** The names Claude Code files a plugin's settings under: from the marketplace, or from a folder. */
const PLUGIN_KEYS = ['mod-firewall@agentic-mods', 'mod-firewall', 'mod-firewall@inline']

export const ALLOWANCE_SETTING = 'pluginConfigs["mod-firewall@agentic-mods"].options'

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** The allowances of the trusted settings layers, together. Anything malformed allows nothing. */
export function allowancesFrom(layers: readonly unknown[]): Allowances {
  const found: Allowances = { allowHosts: [], allowProcesses: [], allowEnv: [], allowSockets: [] }
  for (const layer of layers) {
    const plugins = record(record(layer)['pluginConfigs'])
    for (const plugin of PLUGIN_KEYS) {
      const options = record(record(plugins[plugin])['options'])
      for (const key of ALLOWANCE_KEYS) {
        const list = options[key]
        if (!Array.isArray(list)) continue
        for (const item of list) {
          if (typeof item === 'string' && item !== '' && !found[key].includes(item)) {
            found[key].push(item)
          }
        }
      }
    }
  }
  return found
}
