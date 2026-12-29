# sdlc-guard

Runtime governance Mod for the Agentic SDLC Kit.

## What it does

Intercepts `tool.call` and `tool.check` events and applies the M10 policy
evaluator to destructive shell commands. Claude Code's `Monitor` tool also runs a
shell command, so every `Bash` rule in this file applies to it too:

- `rm -rf` → `file.delete` → require-approval (or deny if scope > N files).
- `git push --force` → `git.force-push` → require-approval.
- `git rebase` → `git.rebase` → require-approval.
- Database migrations → `db.migrate` → require-approval.
- Production database mutations → `db.mutate-production` → deny (fail-closed).
- `npm publish` / `kubectl apply` / `terraform apply` → `release.*` → require-approval.

Approval is REAL: the hook awaits `$.ui.ask('…', ['Allow once', 'Deny'])`
in `tool.call` before letting a require-approval command through. An
unanswered or dismissed question — including a headless run with nobody to
ask, or free text typed into the host's "Something else" — REFUSES the
command. `tool.check` only surfaces `{ decision: 'deny', reason }`; it
answers `allow` for an approval case so the user is asked once, not twice
(#406). Both registrations chain `.catch` so a hook error or timeout
refuses the action (fail closed); the host would otherwise skip a failed
hook and let the command run.

The dialog is plain text (the host does not style it), laid out as short
labelled sections with blank lines between them and the command indented on
its own lines. When a command triggers several rules or touches several
targets, each is listed on its own line. The labels match the host's own
permission dialog:

```text
Allow this destructive command? (sdlc-guard)

Why: Deletes files (file.delete)
Target: /tmp/build-cache

Command:
    rm -rf /tmp/build-cache
```

A command longer than 450 characters is cut in the middle, so its start and
its end are both visible; the full text is in the transcript.

## Control-plane writes

Agent writes through `Write`, `Edit`, `NotebookEdit` and `Bash` are governed where they touch
kit-owned state (`policies/write-guard.ts` for the file tools, `policies/bash-control-plane.ts`
for Bash; the approved kit trust P0 design):

- `.ai-kit/**` (kit state, journal, reports, profile): every agent write is governed.
- `criteria-lock.json` anywhere: governed, before or after a lock exists.
- A feature's plan (`docs/plans/<id>/`) or spec (`docs/specifications/features/<id>/`):
  free until `docs/plans/<id>/criteria-lock.json` exists, governed after it.

Governed means ask when interactive and refuse when the question is unanswered. A headless
session (`session.start` with `isInteractive: false`) denies governed writes outright. An
unknown lock state (a failed `test -e` probe, or an invalid feature id) counts as locked.
Paths are resolved (`..` collapsed) before matching, and a path outside the repository is not
this rule's concern.

Bash writes (`policies/bash-control-plane.ts`) are scanned per simple command, token by token,
and fail closed on what the scan can see:

- A write (a file redirection, or any program not on the read-only list: `cat`, `ls`, `grep`,
  `jq`, `echo`, `test`, ...) whose target or argument names `.ai-kit` or `criteria-lock` is governed.
  `sed -i`, `tee`, `cp`, `mv`, `rm`, `touch`, `sh -c '...'`, and `cd .ai-kit && ...` all are.
- A write through an unresolved path is governed: a `$VAR` or `$(...)` that lands on a redirect
  target or an argument of a known file-writing program (`cp`, `rm`, `tee`, ...), and a glob that
  could reach `.ai-kit`, a dot-directory or `docs/` in any program that is not provably read-only
  (`vim .ai-k*/x`). A `$(...)` in a plain argument, such as `git commit -m "$(cat msg)"`, is not governed.
- A `cd` or `pushd` into an unresolved path (`cd .ai-$X`, `cd "$DIR"`) governs any write in the same
  command line, because a relative write then lands wherever the directory is. A static `cd dist`
  is not governed.
- A write to a feature's plan or spec is governed when that feature is locked (an unknown state
  counts as locked). A bare `docs/plans` or `docs/specifications` root that names no feature is
  governed whenever it is written.
- Reads of `.ai-kit` are never governed: `cat`, `jq`, `grep` and `ls` over it run without a question. The
  one directory whose reads are denied is the signing key directory, below.
- A headless session denies these outright.

Not covered by the Bash scan: a program that builds its own path at run time (`python -c`,
`node -e`, `git apply`), symlinks, and a glob that reaches `docs/` without naming it. Any host
other than Claude Code gets no write interception from this plugin. The core enforcement is still
authoritative: the criteria-lock check in the kit refuses a plan that drifted from its lock,
whatever a write hook allowed.

## Signing key directory

The kit's signing keys live in `~/.config/agentic-sdlc-kit/keys` (under `$XDG_CONFIG_HOME` when it is
set). An agent that can read one can sign its own verdicts, so `policies/key-guard.ts` denies every call
that names the directory. It never asks, in an interactive or a headless session:

- `Bash` and `Monitor`: the raw command text, so `cat`, `cp`, a redirect, `cd` into it and `python -c` with
  the literal path are all denied. So is a path relative to a configuration root named in the same command
  (`cd ~/.config && ls agentic-sdlc-kit`). Text over 128 KiB is denied unread.
- `Write`, `Edit`, `NotebookEdit`, `Read`, `Grep`, `Glob`: the path fields and file globs, not file
  content or Grep's search text. A `Grep` or `Glob` whose base is `~/.config` itself is denied unless its
  glob starts in another literal directory, such as `nvim/**`.
- OpenCode: the same rules on its `bash` (with `workdir` read as a `cd`), `shell`, write, patch, `read`,
  `list`, `grep` and `glob` tools, and on the path fields of a tool it does not know.

The bare `~/.config/agentic-sdlc-kit` directory and a glob or variable below it are denied too, because
they reach `keys/`. So is a glob or variable in the directory's own name when the next segment could be
`keys` (`~/.config/a*/k*/x`, `~/.config/$D/keys/x`), and the file name `completion-verdict.key` anywhere.
Reading `config.yml` there, another application's files under `~/.config`, and a checkout named
`agentic-sdlc-kit`, are allowed.

Because the text is matched and not the resolved path, some harmless calls are denied:

- Text that only mentions the directory or the key file, such as a commit message. Put it in a file and use
  `git commit -F`.
- A scratch home in a test fixture: `mkdir -p /tmp/h/.config/agentic-sdlc-kit` looks like the real
  directory. Create it from the test's own code. Setting `XDG_CONFIG_HOME` in a shell command does not help:
  the control-plane rules ask for approval for any `XDG_CONFIG_HOME=` assignment, and refuse it headless.
- A command that names the configuration root (`~/.config` or `XDG_CONFIG_HOME`) and also any unrelated
  two-segment glob or variable path, or the bare word `agentic-sdlc-kit`: `cp */* ~/.config/`,
  `grep -rn XDG_CONFIG_HOME */*/src`, `ls ~/.config/*/*`. Split the command, or name the directory literally.
- A file whose name contains `completion-verdict.key`, such as `completion-verdict.key.test.ts`.

Not covered:

- A script that opens the key itself (`node script.js`, a test run), a path built at run time and a symlink.
- A recursive copy or search from a parent, in Bash (`cp -r ~/.config /tmp`, `grep -r x ~/.config`,
  `cp -r ~/.config/a* /tmp`) or from above the configuration root in Grep and Glob (`~` or `/`).
- A relative path when nothing in the call names the configuration root, because an earlier call or the
  session already started there. `agentic-sdlc-kit/keys` is still denied.
- Entering the directory through a glob or by stepping back, then using a short path:
  `cd ~/.config/*-kit && cat k*/*`, `cd ~/.config && cd a* && cat k*/*`,
  `cd ~/.config/nvim && cd .. && cat agentic-sdlc-kit/k*/*`. So is a loop or a command substitution that
  produces the path (`for d in ~/.config/*; do cat $d/k*/*; done`, `$(dirname …)/keys`), and
  `find ~/.config -name '*.key' -exec cat {} +`.
- A custom `$XDG_CONFIG_HOME` written out as a literal path (`/custom/cfg/agentic-sdlc-kit`): only
  `agentic-sdlc-kit/keys` and the key's file name are matched there, not the bare directory or a glob.
- Tools other than those listed, such as an MCP file reader in Claude Code or its PowerShell tool
  (`CLAUDE_CODE_USE_POWERSHELL_TOOL`, mainly on Windows), and OpenCode 2.x, whose plugin API no longer has
  the `tool.execute.before` hook this adapter uses.

`kit verdict-key rotate` replaces the trusted key, so any Bash or Monitor text that names both
`verdict-key` and `rotate` is denied, whatever wraps it (`env`, `timeout`, `npx`, a compound command).
A variable holding either word, or a pipe into `xargs`, still gets through.

The agent runs as the same OS user as the key's owner, so this blocks the direct routes only.

## Architecture

Per ADR-0015: policy evaluation is in `policies/` (pure functions,
runtime-independent, unit-tested). Because a Claude Code hooks module may
only import its own files (plus `claude-code` types), the M10 evaluator
and action-classification types are VENDORED into `policies/` and must
stay compatible with `packages/core` / `packages/contracts`. The
`hooks/register.ts` is thin: it wires events to policy functions and
translates the verdict into a host decision (`{ decision, reason }` for
`tool.check`; `{ deny }` or an `$.ui.ask` approval flow for `tool.call`).

## The non-negotiable limitation

This Mod is **not** a security sandbox. It executes with the host process's
permissions. Real isolation requires OS permissions, containers, restricted
credentials, and deployment controls. See `docs/security/SECURITY.md` §4
and ADR-0009.

## Capability manifest

Declared in `.claude-plugin/capabilities.json`:

- hooks: `tool.call`, `tool.check`, `session.start`
- apiAccess: `ui.log`, `ui.ask`, `state.get`, `state.set`, `session.cwd`, `process.run`
- filesystemAccess: existence probe of `docs/plans/<id>/criteria-lock.json`, via `test -e` only
- networkAccess: false
- processExecution: true (`test -e` only, argument array, no shell)
- modifiesToolCalls: true

The installer (M15) validates the source against this manifest before
enabling the Mod.

## Install (user scope)

```
/plugin install sdlc-guard --marketplace shubhamtaywade82/agentic-sdlc-kit
```

Or from a local clone: `claude plugin marketplace add <clone-path>` then `claude plugin install sdlc-guard@agentic-sdlc-kit --scope user`.
