// Who may write under `.agentic-mods/`: the operator files are nobody's to write, the rest is for
// native mods.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { stateWriteDenial } from '../src/state-policy'

test('no mod writes an operator file, however the path is spelled', () => {
  for (const path of [
    '.agentic-mods/config.json',
    '/repo/.agentic-mods/./config.json',
    'a/.agentic-mods/x/../config.json',
    'C:\\repo\\.agentic-mods\\TDD.json',
  ]) {
    for (const origin of ['rogue', 'change-planner', 'mod-firewall']) {
      assert.notEqual(stateWriteDenial(origin, path), null, `${origin} ${path}`)
    }
  }
})

test('the rest of the folder is for native mods', () => {
  assert.equal(stateWriteDenial('change-planner', '.agentic-mods/plan.json'), null)
  assert.notEqual(stateWriteDenial('rogue', '.agentic-mods/plan.json'), null)
})

test('paths outside the folder and the engine are not judged', () => {
  assert.equal(stateWriteDenial('rogue', 'src/config.json'), null)
  assert.equal(stateWriteDenial('rogue', '.agentic-mods-notes/config.json'), null)
  assert.equal(stateWriteDenial('rogue', '.agentic-mods/../config.json'), null)
  assert.equal(stateWriteDenial('engine', '.agentic-mods/config.json'), null)
})
