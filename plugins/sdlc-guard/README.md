# sdlc-guard

Runtime governance Mod for the Agentic SDLC Kit.

## What it does

Intercepts `tool.call` and `tool.check` events and applies the M10 policy
evaluator to destructive Bash commands:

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

The dialog is plain text (the host does not style it), laid out as labelled
lines, with the labels the host's own permission dialog uses:

```text
Approve destructive command? (sdlc-guard)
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
- Reads are never governed: `cat`, `jq`, `grep` and `ls` over `.ai-kit` run without a question.
- A headless session denies these outright.

Not covered by the Bash scan: a program that builds its own path at run time (`python -c`,
`node -e`, `git apply`), symlinks, and a glob that reaches `docs/` without naming it. Any host
other than Claude Code gets no write interception from this plugin. The core enforcement is still
authoritative: the criteria-lock check in the kit refuses a plan that drifted from its lock,
whatever a write hook allowed.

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
