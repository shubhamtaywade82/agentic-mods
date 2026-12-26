// A git gate only works if it sees the git action however the line spells it.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { analyzeCommand } from '../src/classify'
import { readGitActions } from '../src/git-actions'
import { analyzeGitLine } from '../src/git-line'

const HIDDEN: ReadonlyArray<readonly [string, 'commit' | 'push' | 'pr-create']> = [
  // Path-qualified, Windows-suffixed and dashed spellings.
  ['/usr/bin/git push', 'push'],
  ['git.exe push origin main', 'push'],
  ['/usr/lib/git-core/git-push origin main', 'push'],
  ['/usr/bin/gh pr create --fill', 'pr-create'],
  // Nested shells and eval.
  ["bash -c 'git push'", 'push'],
  ['bash -lc "cd sub; git commit -m x"', 'commit'],
  ["sh -o errexit -c 'git push'", 'push'],
  ["bash <<< 'git push'", 'push'],
  ["eval 'git push origin main'", 'push'],
  ["su deploy -c 'git push'", 'push'],
  ["env -S 'git push'", 'push'],
  // Subshells, braces, keywords and a single ampersand.
  ['(git commit -m x)', 'commit'],
  ['{ git commit -m x; }', 'commit'],
  ['if true; then git commit -m x; fi', 'commit'],
  ['deploy() { git push; }; deploy', 'push'],
  ['sleep 1 & git push', 'push'],
  // Wrappers whose options take values.
  ['sudo -u bob git push', 'push'],
  ['sudo -Eu bob git push', 'push'],
  ['timeout 60 git push', 'push'],
  ['timeout -s KILL -k 5 60 git push', 'push'],
  ['nice -n 5 git push', 'push'],
  ['stdbuf -o L git push', 'push'],
  ['xargs -n 1 git push', 'push'],
  ['find . -maxdepth 0 -exec git push \\;', 'push'],
  ['2>/dev/null git push', 'push'],
  // Global options before the subcommand.
  ['git --namespace x push', 'push'],
  ['git --config-env core.x=VAR commit -m x', 'commit'],
  ['gh -R o/r pr create', 'pr-create'],
  ['gh pr --repo o/r create', 'pr-create'],
  ['gh pr new', 'pr-create'],
  // Commands that run or are another spelling of a gated action.
  ['git subtree push --prefix=dist origin gh-pages', 'push'],
  ['git send-pack origin main', 'push'],
  ["git submodule foreach 'git push'", 'push'],
  ["git rebase -x 'git push' main", 'push'],
  ['gh repo create o/r --source=. --push', 'push'],
  // gh api writes.
  ['gh api repos/o/r/pulls -f title=t -f head=h -f base=main', 'pr-create'],
  ['gh api -X POST repos/{owner}/{repo}/pulls --input body.json', 'pr-create'],
  ['gh api --method=PATCH repos/o/r/git/refs/heads/main -f sha=abc', 'push'],
  ['gh api -XPUT repos/o/r/contents/a.txt -f message=m -f content=eA==', 'push'],
  [
    "gh api graphql -f query='mutation { createPullRequest(input: {}) { clientMutationId } }'",
    'pr-create',
  ],
  // Substitutions and continued lines.
  ['echo "$(git push)"', 'push'],
  ['x=`git push`', 'push'],
  ['git \\\npush', 'push'],
  ["# don't\ngit push", 'push'],
]

const NOT_AN_ACTION: readonly string[] = [
  'git status',
  'git log --grep "git push"',
  'echo "git push"',
  "printf '%s' 'bash -c git push'",
  'command -v git',
  "cat <<'EOF'\ngit push\nEOF",
  '# git push',
  'gh pr view 12',
  'gh api repos/o/r/pulls',
  'gh api -X GET repos/o/r/pulls -f state=open',
  'gh api repos/o/r/issues -f title=t',
  "gh api graphql -f query='query { viewer { login } }'",
  'eval "$(rbenv init -)"',
  'git fetch && eval "$(direnv export bash)"',
  '"$HOME/bin/tool" --version',
  "bash -c 'npm test'",
  'find . -name "*.ts" -exec wc -l {} +',
]

test('a here-document written to a file stays in view, as the Kit parser reads it', () => {
  assert.deepEqual(analyzeCommand("cat <<'EOF' > run.sh\ngit push\nEOF").gitActions, ['push'])
})

test('a gated git action is found however the line spells it', () => {
  for (const [line, action] of HIDDEN) {
    assert.ok(
      analyzeCommand(line).gitActions.includes(action),
      `${JSON.stringify(line)} -> ${action}`,
    )
  }
})

test('a line that only mentions git has no gated action', () => {
  for (const line of NOT_AN_ACTION) {
    assert.deepEqual(analyzeCommand(line).gitActions, [], JSON.stringify(line))
  }
})

test('dangers are seen through the same wrappers, paths and shells', () => {
  const rules = (line: string) => analyzeCommand(line).dangers.map((hit) => hit.rule)
  assert.ok(rules('/bin/rm -rf build').includes('recursive-force-delete'))
  assert.ok(rules('sudo -u root rm -rf build').includes('recursive-force-delete'))
  assert.ok(rules("bash -c 'git reset --hard'").includes('git-hard-reset'))
  assert.ok(rules('git -C sub push --force').includes('git-force-push'))
})

test('a plain action spelled with a path or a wrapper stays covered by current evidence', () => {
  for (const line of [
    '/usr/bin/git push',
    'timeout 60 git push',
    'git --namespace x push',
    '{ git commit -m x; }',
    'gh -R o/r pr create --fill',
  ]) {
    assert.equal(analyzeGitLine(line).problem, null, line)
  }
})

test('an action the evidence cannot follow reports why, even after a plain one', () => {
  for (const line of [
    "bash -c 'git push'",
    "git push && bash -c 'rm f; git commit -am y; git push'",
    'git push origin HEAD && find . -exec git push \\;',
  ]) {
    assert.notEqual(analyzeGitLine(line).problem, null, line)
  }
})

test('a git action run from interpreter code written in the line is reported', () => {
  for (const line of [
    `python3 -c "import subprocess; subprocess.run(['git','push'])"`,
    `python -c 'import os; os.system("git commit -am x")'`,
    `node -e "require('child_process').execSync('git push')"`,
    `node --eval="require('child_process').spawnSync('gh',['pr','create'])"`,
    `ruby -e 'system("git push")'`,
    `perl -e 'system("git push")'`,
    `X='git push' python3 -c "import os; os.system(os.environ['X'])"`,
    `CODE='git push'; python3 -c "$CODE"`,
  ]) {
    assert.ok(readGitActions(line).unreadable.length > 0, line)
  }
})

test('interpreter code that runs no git action is left alone', () => {
  for (const line of [
    `node -e "const a = []; a.push(1); console.log(a)"`,
    `python3 -c "print('commit message')"`,
    `git commit -m x && python3 -c "print(1)"`,
    `ruby -e 'puts [1].push(2)'`,
  ]) {
    assert.deepEqual(readGitActions(line).unreadable, [], line)
  }
})
