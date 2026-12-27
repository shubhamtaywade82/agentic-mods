// Which command lines the evidence gate can vouch for: nothing before the git action may change
// the tree, and the action must run in a directory the gate can resolve.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { analyzeGitLine } from '../src/git-line'

const COVERED: readonly string[] = [
  'git commit -m "change"',
  'git add -A && git commit -m "feat(x): y"',
  'git status && git diff --stat && git commit -m x',
  'git push origin HEAD 2>&1 | tail -5',
  'git push > /dev/null 2>&1',
  'git push &>/dev/null',
  'git push origin HEAD && gh pr create --fill',
  "git commit -m 'use `foo` and $(bar) literally'",
  'git commit -m "$(cat <<\'EOF\'\nfix: say "hi" (twice) && $(rm f)\n\nbody\nEOF\n)"',
  'gh pr create --title t --body "$(cat body.md)"',
  "# don't forget the message\ngit commit -m x",
  "git commit -F - <<'EOF'\nfix: handle `x`\nEOF",
  'set -e; git add -A; git commit -m x',
]

const NOT_COVERED: readonly string[] = [
  'echo x >> f.txt && git commit -am y',
  'git commit -am y > f.txt',
  'sed -i s/a/b/ f && git commit -am y',
  'npm test && git commit -m x',
  'git commit -m a && git push',
  'git checkout other && git push',
  'echo "$(rm f)" && git commit -m x',
  'echo $(rm f) && git commit -m x',
  'git commit -F <(sed -i s/a/b/ f; echo m)',
  'git commit -m "`rm f`"',
  'git commit -am "$(cat f; rm g)"',
  "# don't\nrm f && git commit -m x",
  'env --chdir=../other git push',
  'sudo --chdir=/other git commit -m x',
  'GIT_DIR=/other/.git git push',
  'export GIT_WORK_TREE=/other && git commit -m x',
  'git --git-dir=/other/.git commit -m x',
  'git -c core.worktree=/other commit -m x',
  'cd "$TARGET" && git commit -m x',
  'cd - && git push',
  'popd && git push',
  '(cd sub) && git commit -m x',
  'git commit -m "unclosed',
]

test('a line that leaves the tree alone before the git action is covered', () => {
  for (const line of COVERED) assert.equal(analyzeGitLine(line).problem, null, line)
})

test('a line the evidence cannot vouch for reports why', () => {
  for (const line of NOT_COVERED) assert.notEqual(analyzeGitLine(line).problem, null, line)
})

test('cd and -C are reported in shell order for the caller to resolve', () => {
  assert.deepEqual(analyzeGitLine('cd a && git -C b push').directories, [['a', 'b']])
  assert.deepEqual(analyzeGitLine('git push').directories, [])
})
