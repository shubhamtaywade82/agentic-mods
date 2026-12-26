// An alias is another spelling of a git action, so a gate follows it or refuses the line.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { type AliasLookup, ghAliasValue, resolveGitActions } from '../src/git-actions'

const configured =
  (values: Record<string, string>): AliasLookup =>
  async (tool, name) =>
    values[`${tool} ${name}`] ?? null

test('git and gh aliases resolve to the action they run', async () => {
  const lookup = configured({
    'git ci': 'commit -v',
    'git up': 'ci',
    'git ship': '!git push "$@"',
    'gh shipit': 'pr create --fill',
  })
  for (const [line, action] of [
    ['git ci -m x', 'commit'],
    ['git up', 'commit'],
    ['git ship origin main', 'push'],
    ['gh shipit', 'pr-create'],
  ] as const) {
    const found = await resolveGitActions(line, lookup)
    assert.deepEqual(found.actions, [action], line)
    assert.equal(found.indirect, true, line)
  }
})

test('a name that is no alias, or an alias of something else, gates nothing', async () => {
  const lookup = configured({ 'git st': 'status -sb' })
  for (const line of ['git st', 'git lfs pull', 'git push-to-nowhere']) {
    const found = await resolveGitActions(line, lookup)
    assert.deepEqual([found.actions, found.unreadable], [[], []], line)
  }
})

test('an alias that cannot be told is reported', async () => {
  const failing: AliasLookup = async () => {
    throw new Error('no git')
  }
  assert.equal((await resolveGitActions('git ci', failing)).unreadable.length, 1)
  const loop = configured({ 'git a': 'b', 'git b': 'a' })
  assert.equal((await resolveGitActions('git a', loop)).unreadable.length, 1)
})

test('a line that redefines an alias is not judged by the configured value', async () => {
  const lookup = configured({ 'git st': 'status' })
  const found = await resolveGitActions('git config alias.st push && git st', lookup)
  assert.equal(found.unreadable.length, 1)
})

test('gh alias listings are read by name, and a multi-line value is refused', () => {
  const listing = 'co: pr checkout\nshipit: "pr create --fill"\nbig: |-\n'
  assert.equal(ghAliasValue(listing, 'co'), 'pr checkout')
  assert.equal(ghAliasValue(listing, 'shipit'), 'pr create --fill')
  assert.equal(ghAliasValue(listing, 'none'), null)
  assert.throws(() => ghAliasValue(listing, 'big'))
})

test('an alias run on a line that supplies settings is reported, whatever is configured now', async () => {
  const lookup = configured({})
  for (const line of [
    'git -c include.path=/tmp/x ci -m y',
    'git -c alias.ci=status -c include.path=/tmp/x ci -m y',
    'X=commit git --config-env=alias.ci=X ci -m y',
    'X=commit git --config-env alias.ci=X ci -m y',
    'HOME=/tmp/h git ci -m y',
    'XDG_CONFIG_HOME=/tmp/h git ci -m y',
    'env HOME=/tmp/h git ci -m y',
    'export HOME=/tmp/h; git ci -m y',
    'GIT_CONFIG_GLOBAL=/tmp/g git ci -m y',
    'GIT_DIR=/tmp/r/.git git ci -m y',
    'git --git-dir=/tmp/r/.git ci -m y',
    'git config include.path /tmp/x && git ci -m y',
    'printf "[alias]\\nci=commit\\n" >> .git/config && git ci -m y',
    'GH_CONFIG_DIR=/tmp/gh gh shipit',
  ]) {
    const found = await resolveGitActions(line, lookup)
    assert.equal(found.unreadable.length, 1, line)
  }
})

test('settings on a line that runs no alias change nothing', async () => {
  const lookup = configured({})
  for (const [line, actions] of [
    ['HOME=/tmp/h git status', []],
    ['git -c core.quotepath=off log --oneline', []],
    ['GIT_DIR=/tmp/r git commit -m y', ['commit']],
  ] as const) {
    const found = await resolveGitActions(line, lookup)
    assert.deepEqual([found.actions, found.unreadable], [actions, []], line)
  }
})
