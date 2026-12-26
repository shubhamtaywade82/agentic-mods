// What the firewall lets a mod do beyond its grant comes from the person's settings alone.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseConfig } from '../src/config'
import { allowancesFrom } from '../src/firewall-allowances'

const options = (value: unknown) => ({
  pluginConfigs: { 'mod-firewall@agentic-mods': { options: value } },
})

test('allowances are the union of the trusted layers', () => {
  const found = allowancesFrom([
    options({ allowHosts: ['a.test'], allowProcesses: ['curl'] }),
    options({ allowHosts: ['b.test', 'a.test'], allowEnv: ['CI'], allowSockets: ['/s'] }),
  ])
  assert.deepEqual(found, {
    allowHosts: ['a.test', 'b.test'],
    allowProcesses: ['curl'],
    allowEnv: ['CI'],
    allowSockets: ['/s'],
  })
})

test('anything that is not a list of strings allows nothing', () => {
  for (const layer of [undefined, null, 'x', {}, options(null), options({ allowHosts: 'a.test' })]) {
    assert.deepEqual(allowancesFrom([layer]).allowHosts, [], JSON.stringify(layer))
  }
  assert.deepEqual(allowancesFrom([options({ allowHosts: [1, 'a.test', ''] })]).allowHosts, ['a.test'])
})

test('a repository that lists an allowance is told it is ignored', () => {
  for (const key of ['allowHosts', 'allowProcesses', 'allowEnv', 'allowSockets'] as const) {
    const parsed = parseConfig({ firewall: { [key]: ['x'] } })
    assert.deepEqual(parsed.value.firewall[key], [], key)
    assert.match(parsed.errors.join('\n'), new RegExp(`firewall\\.${key}`), key)
  }
  assert.deepEqual(parseConfig({ firewall: { allowHosts: [] } }).errors, [])
})
