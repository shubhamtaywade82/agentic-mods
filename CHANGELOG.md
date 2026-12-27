# Changelog

## Unreleased

### Changed

- Every mod whose code changed after its last version bump has a new version, so Claude Code now
  offers installed copies what 0.4.0 changed, and the change below.
- When `dependency-radar`, `migration-sentinel`, `switchboard` or `contract-compatibility-guard`
  crashes, the edit still goes in, a notice says it went unchecked and Claude is told the same.
  `dependency-radar` and `migration-sentinel` also stop showing the last PASS. A failure elsewhere in
  the call is passed on as it is. In 0.4.0 these four refused the edit.

## 0.4.0

### Breaking

- The minimum Claude Code version is 2.1.358 (was 2.1.330), and CI no longer tests older versions.
  Before Claude Code 2.1.339, a hook's `.catch` handler had 1 second to run; from 2.1.339 it has 15
  ([Mods reference, Limits](https://code.claude.com/docs/en/plugins/mods/reference#limits)).

- Five mods are removed, because Claude Code or another mod already does their job. When Claude Code
  next reads the marketplace it drops them from your settings and says so. Nothing replaces them
  automatically.

  | Removed           | Use instead                                      |
  | ----------------- | ------------------------------------------------ |
  | `cache-clock`     | `/usage`, or the prompt-cache status line fields |
  | `next-steps`      | Claude Code's prompt suggestions                 |
  | `pulse`           | `trace` for tool calls, `/context` for context   |
  | `session-wrapped` | `/usage` and `/insights`                         |
  | `turn-replay`     | `/diff`, which steps through each turn           |

- The `backend`, `frontend` and `node-typescript` presets no longer list `turn-replay` and
  `next-steps`.

### Changed

- `rfe-explorer` 0.4.0 follows the Ruby class under `app/` or `lib/` that Claude is reading or
  editing. It shows its symbols, direct and indirect callers, data dependencies and related tests, as
  the Agentic SDLC Kit (1.32.0 or later) answers them, and says whether that still matches the app.
  Before, it showed only the snapshot saved at `kit feature <ID> verify`; that is now `/rfe saved`.
- `rfe-explorer` asks in the background, one file at a time, once edits have settled. An edit marks
  the answer on screen as older at once, and the new one replaces it. The Kit reads the whole app for
  each answer: about 8 seconds on a mid-size app and 30 on a very large one. Nothing is asked while
  the pane is closed or behind another one.
- With Kit 2.18.0 and `rfe-mcp` 0.8.0 or later, `rfe-explorer` 0.4.1 shows direct callers and
  related tests about 5 seconds after an edit, also on a very large app, and asks for the full answer
  once, when Claude's turn ends. Until then the pane says that indirect callers and data links are
  still to be checked. With older versions it works as described above and names those two.
- `rfe-explorer` shows the Kit's own reason when a question fails, where it said `kit code exited 1`.
- `rfe-explorer` opens its pane by itself, once per session, at the first such file, without taking
  focus. Where something is missing it names the one command to run next. `/rfe manual` stops it from
  opening by itself, and `/rfe off` stops it from following at all.
- `mission-control` 0.4.0 is a live pane. It shows the main agent, its subagents and every tool call
  from the moment each starts, with times that count up each second, and the files Claude is reading
  and editing, each under the file that imports it. Before, it listed subagents only and redrew only
  on their events. The clock runs only while something does, and no model is called.
- `mission-control` now opens its pane by itself, once per session, at the first tool call or
  subagent. It never takes focus, and a pane you close stays closed. `/subagents off` stops it from
  opening by itself, in later sessions too, and `/subagents auto` turns it back on. Claude Code gives
  a pane nobody asked for room only from 144 terminal columns, or 110 once you have opened it
  yourself. In a narrower terminal the line above the prompt shows the running call instead.
- `mission-control` shows the current turn. Subagents still at work carry over to the next one. For
  the whole session, use `/trace-tree`.
- `/subagents` and `/trace-tree` open their pane while Claude is working. They used to wait for the
  turn to end.
- `mission-control` and `trace` ask Claude Code for its list of agents each second while a subagent
  runs. A subagent whose end was never announced is closed as that list has it. One the list leaves
  out, such as a workflow's agent, is never called finished: its row stays, and its time counts up
  while one of its calls runs.

### Fixed

- `dependency-radar` no longer tells the agent an edit was refused when its analysis fails after the
  edit went through. It says the edit was made and needs checking by hand.
- `trace` 0.3.0 draws a tool call and a subagent when they start, and counts their time up. It used
  to draw a call only after it had finished.
- `trace` marks a tool call that ended in an error as failed. It used to show it as completed.
- A failure inside `mission-control` or `trace` never reaches the tool call, turn or subagent it
  watches. It goes to the debug log (`claude --debug`) instead.
- Rows in `mission-control` and `trace` show `[redacted]` in place of a token or password they
  recognise in a command, a description or an error.

## 0.3.0

Every native mod has a new version, so Claude Code now offers installed copies the changes below.
The four vendored Kit plugins keep their Kit versions.

### Breaking changes

- `evidence-gate`: `.agentic-mods/config.json` can no longer loosen it. `evidence.gateMode` `warn`
  and `observe` are ignored, `evidence.maxAgeMinutes` can only lower the 30 minute default, and a
  repository with no `evidence.commands` (or a config that is not JSON) is refused.
- `evidence-gate`: a git action is refused on a tree no check measured, including
  `npm test && git commit` on one line.
- `workflow-conductor`: only `feature-development` and `bug-fix` run, through the Agentic SDLC Kit
  CLI 0.9.1 or later. The other seven workflow ids are refused.
- `verify`: `/verify-run` runs only the commands declared under `evidence.commands`.
- `verify`, `mod-firewall` and `workflow-conductor` now ask for or deny Kit control-plane writes and
  human-only Kit commands.
- `incident-timeline`: while an incident is open, a destructive command runs only after its code is
  typed, and an always-block command is refused.
- Renamed commands: `/trace` is `/trace-tree`, `/tdd` is `/tdd-cycle`, `/release` is `/release-gate`.
- An approval question that nobody can answer is a deny.
- `evidence-gate`, `command-guard` and `incident-timeline` read a command however the line spells it,
  so some lines that ran unprompted now ask or are refused. A gated git action reached through another
  shell or an alias is refused even with current evidence.
- `mod-firewall`: `warn` mode, the default, now refuses what `enforce` refuses and shows a notice.
  There is no watch-only setting.
- `mod-firewall`: `firewall.allowHosts`, `allowProcesses`, `allowEnv` and `allowSockets` in
  `.agentic-mods/config.json` are ignored. They are read from your Claude settings or managed policy.
- `mod-firewall`: a mod's name no longer exempts it, the whole of `argv[0]` is judged, and extra
  environment variables and Unix sockets are refused unless listed.
- `mod-firewall` refuses a mod's write inside a `.git` folder, to a git config file, to a Claude Code
  settings file and to the mods' own files under `.agentic-mods/`.
- Repository config can no longer unprotect a default secret file, or set `mod-firewall`,
  `architecture-guard` or the change contract to `observe`.
- Commands that loosen a gate or settle a record run only when you type them.
- `guardian` withholds a tool result it cannot check for secrets.
- `tdd-conductor` blocks production writes when the Kit stops answering during a run or after it set
  lockdown, and while a run is unfinished with no Kit installed.

### Upgrading from 0.2.0

1. In each repository that uses `evidence-gate`, declare `evidence.commands` in
   `.agentic-mods/config.json`. Run `/evidence run` before commit, push or pull request, and run the
   git command on its own line.
2. For `workflow-conductor`, and for any repository with an unfinished Kit run, install the Kit CLI:
   `npm install -g @agentic-sdlc-kit/cli`.
3. If you use `mod-firewall`, list what your other mods reach or start beyond their own grants in
   `~/.claude/settings.json` (or managed policy), spelled as the mod spells it. Merge this into the
   file you have:

   ```json
   {
     "pluginConfigs": {
       "mod-firewall@agentic-mods": {
         "options": { "allowHosts": [], "allowProcesses": [], "allowEnv": [], "allowSockets": [] }
       }
     }
   }
   ```

4. In each repository, remove the `firewall.allow*` lists, `mode: observe` and any exception for a
   default secret file from `.agentic-mods/config.json`. They no longer apply.
5. Refresh the marketplace, then update every installed mod (dependencies included). Run this inside
   each project that has project or local scoped installs:

   ```bash
   claude plugin marketplace update agentic-mods
   claude plugin list --json |
     jq -r '.[] | select(.id | endswith("@agentic-mods")) | "\(.id) \(.scope)"' |
     while read -r id scope; do claude plugin update "$id" --scope "$scope"; done
   ```

6. Run `/reload-plugins`, or start a new session. With `mod-firewall` installed, `/firewall` shows the
   allowances in effect.

### Fixed

- `tdd-conductor` blocks production writes when `kit --version` stops answering while a Kit run is
  active, or after the Kit had set lockdown, instead of falling back to the local rules. A repository
  with an unfinished run and no Kit installed is now blocked until the Kit is installed.
- `pulse`, `trace` and `mod-template` add to the spinner suffix instead of replacing it.
- `trace` cancels only the open tools of the agent whose turn completed.

### Security

- Git actions are recognised however a line spells them: a path (`/usr/bin/git`, `git.exe`),
  `bash -c`, `eval`, subshells, braces, a single `&`, wrappers with option values (`sudo -u`,
  `timeout`, `xargs`, `find -exec`), global options (`git --namespace`, `gh -R`), git and gh
  aliases, and `gh api` writes. `evidence-gate` refuses a line that hides what it runs. With current
  evidence it still wants the action written as itself, not through another shell or an alias.
  Behaviour change: `command-guard` and `incident-timeline` now also see destructive commands behind
  those spellings, so some lines that ran unprompted now ask or are refused. Not covered: scripts and
  programs the line runs by file, and aliases from your shell profile or `GIT_CONFIG_*` variables.
- An alias run on a line that supplies its own settings (`-c`, `--config-env`, `HOME=`, `GIT_DIR=`,
  a write to a git config file) is refused, and so is interpreter code (`python3 -c`, `node -e`)
  that may run a git action.
- Breaking: `mod-firewall` in `warn` mode, the default, now refuses what `enforce` refuses and
  also shows a notice. A mod that only drew a warning is now stopped until you allow it. No
  setting brings back watching without refusing.
- Breaking: `mod-firewall` refuses a mod's write inside a `.git` folder or to your global git
  config, in every mode. Git runs programs those files name.
- Breaking: `firewall.allowHosts`, `allowProcesses`, `allowEnv` and `allowSockets` are no longer read
  from `.agentic-mods/config.json`. List them in `~/.claude/settings.json` or managed policy, under
  `pluginConfigs["mod-firewall@agentic-mods"].options`. `/firewall` shows what is in effect.
- `mod-firewall` refuses a mod's write to a Claude Code settings file, in every mode.
- `mod-firewall` judges the whole of `argv[0]`, so a path is no longer the program of the same name,
  and refuses extra environment variables and Unix sockets unless `firewall.allowEnv` or
  `firewall.allowSockets` lists them. In `enforce` mode redirects are not followed. Only the engine
  and built-in mods are exempt, by tier; a mod of this repository gets the exact git, gh and Kit
  commands and the hosts it needs, plus the commands the operator files declare, instead of
  everything. A borrowed name buys no `git -c`, `--exec-path` or other Kit subcommand.
  Behaviour change: list a path in `allowProcesses` as the mod spells it.
- `mod-firewall` no longer loses audit lines when a session decides several calls at once.
- `.agentic-mods/config.json` cannot quieten `mod-firewall`, `architecture-guard` or the change
  contract: `mode` `observe` is ignored and reported by `/agentic doctor`, and `warn` stays the
  default. Breaking for repositories that set `observe`.
- `guardian` withholds a tool result it cannot check for secrets instead of passing it on.
- The default secret files stay protected whatever `.agentic-mods/config.json` says:
  `guard.protectedPaths` only adds to them, and `guard.protectedExceptions` releases only what the
  configuration added. Breaking for a repository that had excepted a default file.
- Mod commands that loosen a gate or settle a record (`/tdd-cycle exception`, `/contract
allow|close|mode`, `/finding set <id> verify|reject|defer`, `/incident close`, `/lesson
approve|reject|retire`, `/change-plan contract`, and `/lock capture` or `/architecture scan` over a
  baseline) run only when you type them, here or over the bridge. Another mod or an SDK run is
  refused.
- `mod-firewall` judges programs a mod starts through `$.process.spawn` (also `open` and `send`)
  by the same rules as `$.process.run`.
- `mod-firewall` refuses a mod's write to the files that configure mods (`config.json`, `tdd.json`
  and the other operator files under `.agentic-mods/`), and refuses mods it does not know any write
  under that folder. These two hold in every firewall mode.
- `evidence-gate` cannot be loosened from `.agentic-mods/config.json`. `evidence.gateMode` `warn` and
  `observe` are ignored, `evidence.maxAgeMinutes` may only lower the 30 minute default, and a
  repository with no evidence commands (or a config that is not JSON) is refused instead of warned.
  Breaking for repositories that relied on those: declare `evidence.commands`, and run
  `/evidence run` before commit, push or pull request.
- `incident-timeline` 0.3.0 enforces the strict command profile it announces: while an incident is
  open, a destructive command runs only after its code is typed, and an always-block one is refused.
  Until now only `command-guard` did this, and no preset installs it. `command-guard` 0.3.0 leaves
  the incident hold to `incident-timeline`, so with its default `button` tier a destructive command
  during an incident asks in the permission dialog and then for the code.

### Fixed

- Every mod's `capabilities.json` now states the events it hooks and the access its bundle uses.
  `pnpm check` fails when they differ.
- `evidence-gate` no longer approves a commit, push or pull request on a tree no check measured: an
  edit made while a check ran, a command earlier in the line that changes the tree, a git action
  aimed at another repository, a session started in a subdirectory, a changed file that cannot be
  read, and an empty `evidence.required` are now refused (or warned, per `evidence.gateMode`).
  Behaviour change: a line such as `npm test && git commit` is refused; run the git command on its
  own. A check that writes files git does not ignore is recorded as stale.
- `verify` applies `evidence.runTimeoutMs` to `/verify-run` commands, capped at 10 minutes.

### Changed

- `tdd-conductor` 0.4.0 takes strictness and "a governed run is active" from `kit tdd-gate status`
  (Kit 2.15.0 or later), not from `.agentic-mods/tdd.json` and its own scan of the run files. The
  Kit's trusted config decides; `tdd.json` strictness is deprecated (removed after one release) and
  is passed as a tighten-only request, so it can raise the gate and never lower it. The default is
  now `enforced`, which gives the same write verdicts as the old `advisory` default. When the Kit is
  recent enough but `kit tdd-gate status` fails or answers something other than schemaVersion-1
  JSON, production writes are refused with the reason and there is no looser fallback (closes
  UEO-G2). With no Kit 2.15.0 or later the previous local reading stays, with the same default.
  `/tdd-cycle status` shows the strictness, its source, ignored requests and which path is in force.

- `tdd-conductor` 0.3.0 stops refusing docs, config, refactor and spike edits just because no TDD
  cycle was started. It asks the kit for the write verdict (Kit ADR-0052): with no cycle in progress
  a production write is advised with a toast, unless a kit feature or fix run is active or
  `.agentic-mods/tdd.json` sets `strictness: lockdown`. Inside a cycle nothing changes. The verdict
  is looked up on the kit's `core/tdd-gate` entry, so with Kit 2.9.0 (which lacks it) the previous
  rule still applies; `/tdd-cycle status` reports the rule in force. Its capability manifest now
  declares the process execution and reads it already performs.

### Added

- README install guide for users: add the marketplace, install a mod or a whole preset, update and
  uninstall. Verified from GitHub into a clean Claude Code config: a mod installs, loads and answers
  its command, `engineering-cockpit` brings its eight dependencies, and the `essential` preset
  installs all 13 plugins.

### Added (kit loop measurement)

- `pnpm measure:kit`: runs golden tasks (`measurements/kit-loop/golden/`) through the kit's orchestration loop
  and reports convergence, attempts per phase, denied tool calls, tokens and time. `--dry-run` prepares each
  project and starts its feature without an agent. A live run spends model calls. The summary is in
  `packages/core/src/kit-measure.ts`, and unreported fields come back as `not reported`, never as zero.

### Added (kit loop)

- `/workflow run` on a kit-backed run starts the kit's own orchestration loop (`kit feature|fix <id> run`).
  The kit drives an agent through the TDD phases and checks each with its evidence gate. The plan is checked
  first, and a blocked kit (no agent runtime installed) is reported as blocked, not as a failure.

### Changed

- `workflow-conductor`: `feature-development` and `bug-fix` are run by the Agentic SDLC Kit (CLI
  0.9.1 or later, `npm install -g @agentic-sdlc-kit/cli`). The kit owns their run state, phases and
  evidence. This mod reads the kit's `next --json` answer, runs the phase command it names as argv, and
  keeps one pointer to the run. It checks every verification command in `plan.json` before a phase that
  executes it. Any other workflow id is refused as unknown: this mod's own stage engine was removed, so
  the other seven workflows no longer run through Mods. Moving them to the kit is planned, not done.

### Fixed (vendored Kit guards)

- `plugins/`: the four vendored Kit plugins are byte-identical copies of Kit release v2.6.0. The old
  copy, pinned to a bare commit, was missing 13 safety rules (sdlc-guard control-plane writes and
  human-only Kit commands; secret-guard fail-closed redaction). `scripts/sync-vendored-plugins.mjs`
  now pins a release tag and its commit, compares bytes, fails on missing or extra files and on
  version mismatches, and CI runs the Kit's own plugin tests against the vendored files.

### Changed (behaviour, version bumps)

- `verify` 0.2.0, `mod-firewall` 0.3.0, `workflow-conductor` 0.3.0: their Bash policy comes from the
  vendored sdlc-guard, so they now ask or deny Kit control-plane writes and human-only Kit commands
  (for example `accept-changes` and `elicit --exempt`, under any runner such as `npx` or `pnpm`) that
  they allowed before.

### Fixed

- `verify`: `/verify-run` runs only the commands declared under `evidence.commands` in
  `.agentic-mods/config.json`. Before, it executed any text typed after the command through
  `$.process.run`, outside the Bash guards. Declared commands pass the process policy, run once, and
  are not retried. Model and effort escalation never reached the executor, so it is removed.
- `mod-firewall`: the destructive-operation policy applies to every process launch except the
  engine's own. Trusting a native mod exempts it from the allowlist, never from that policy. The policy
  reuses the sdlc-guard classifier vendored from agentic-sdlc-kit.
- Workflow gates fail closed. A stage whose gate is missing from the catalogue blocks the transition,
  and a gate with no facts never passes. Lookups use the catalogue's own keys, so `constructor` is not a
  gate. A catalogue that fails validation refuses start, advance and defer, and reports every problem.
- CI: the offline release gate runs on every pull request: build from source, drift check on committed
  bundles and registry, unit tests, lint, validate. Before, CI ran only an 8-mod stub typecheck.

### Added

- Unit tests for `packages/core` (`pnpm test:core`, 22 cases): process policy and argv quoting, workflow
  gate failure modes, the shipped workflow and gate catalogues, and declared-check verification.
- Behaviour tests through the engine hooks, 25 cases: `verify` runs only declared checks, once, and
  refuses destructive or undeclared ones (`verify/tests/declared-checks.test.ts`); `command-guard` refuses
  always-block commands and secret-file reads and holds confirm-level commands for approval
  (`command-guard/tests/guard-behaviour.test.ts`); `guardian` refuses a write that carries a secret and
  redacts secrets in results (`guardian/tests/secret-hooks.test.ts`); `workflow-conductor` will not
  advance past an unmet gate and refuses unknown workflows and stages (`workflow-conductor/tests/gates.test.ts`).
  Disabling the guard in each case makes its tests fail.

### Design

- One look across the catalog: `packages/core/src/ui.tsx` holds the palette (theme keys, so colors
  follow the person's theme), the glyphs (✓ ✗ ○ ● ▲ ⊘) and the blocks every surface is built from:
  title rows with verdict chips, bordered state cards, meters, one-line bands and empty states
  that name the command to run.
- Every pane is rebuilt on it: mission-control (agent cards, files touched, a live band while
  agents run), trace (a connector-drawn tree with durations, in a pane), engineering-cockpit (gate
  chips and a gates-passing meter), workflow-conductor (a stage stepper), evidence-gate,
  review-tracker (finding cards by severity), test-impact, turn-replay (colored diff with
  previous/next), pr-readiness, task-orientation, debug-timeline, architecture-guard and
  markdown-preview. Every band above the prompt uses the same one-line form, and session-meter draws
  a context gauge.
- Each redesigned surface has a render test that mounts it on the terminal and the desktop app.

### Fixed

- Approval questions could appear twice for one command: guardian and command-guard each opened
  their own question. They now ask through Claude Code's permission dialog (`tool.check`), so guards
  that hold the same command share one dialog, and an ask nobody can answer is a deny.
  command-guard's typed-code tier still asks for its code. The vendored `sdlc-guard` asks on its
  own and then through the dialog as well; that needs a fix upstream in agentic-sdlc-kit.

### Fixed (from the manual live pass)

- Every preset left out some of its mods' dependencies; `engineering-cockpit` alone needs eight. A
  session started with `--plugin-dir` loads only the folders it is given and a mod with a missing
  dependency never loads, so the cockpit never loaded from a preset loaded that way. Presets now list their full dependency closure, and
  `pnpm registry` fails a preset that misses one.
- The README preset table was out of date; it now matches `presets/*.json`.
- guardian's README says to load one approval guard: guardian, `command-guard` and `sdlc-guard`
  together ask twice for the same command.

Fixes from the review of the full catalog. Each fix has a test under the mod's `tests/`.

### Fixed

- `review-tracker`: an unreadable `findings.json` read as "no findings", so the next `/finding add`
  overwrote every recorded finding. It is now reported and left untouched; the gate is rebuilt from
  the file at session start.
- `verify`: `/verify-run` ran its text through `bash -c`, ignored the exit code, and checked for the
  task's first word. It now runs argv without a shell and passes only on exit 0.
- `trace`: every finished tool was re-closed as cancelled at the end of the turn, and subagents never
  closed. Tools keep their status, subagents close on their own `turn.complete`, nodes get a duration.
- `test-impact`: new untracked files were never reported as untested, an edited test was never
  selected, and a failing `git status` read as "nothing changed".
- `tdd-conductor` / `workflow-conductor`: `/tdd green` during REFACTOR was rejected, so the refactor
  gate could never pass. It now verifies the refactor. NotebookEdit is gated like Edit and Write, the
  exception log appends, and a test path starting with `-` is refused.
- `release-conductor`: a changelog committed since the last tag counts as updated; paths in
  `release.json` outside the repository are refused instead of probed.
- `sdlc`: prompts pointed at skill files the mod does not ship; they are now self-contained.
- `session-wrapped` and `response-modes`: counters and the chosen style leaked into later sessions.
- `session-meter`: a crossed threshold toasted on every measurement; it now toasts once per crossing.
- `worktree-orchestrator`: a failed `git status` showed as "0 uncommitted"; it now says unknown.
- `pr-readiness`: the pane said "Release readiness". README paths now point at `src/`.
- `observability-verifier`, `performance-budget`, `regression-orchestrator`: a malformed config file
  read as "nothing configured". It is now reported as invalid JSON (shared `readJsonFile` in core).
- `next-steps`: denied or failed edits counted as changes; only edits that ran count now.
- `regression-orchestrator`: dropped a stored assessment that nothing read.

### Changed

- Found by the live smoke test: `/trace`, `/tdd` and `/release` are names that popular plugins and
  skills already own, and the engine refused them. They are now `/trace-tree`, `/tdd-cycle` and
  `/release-gate`.
- Every mod registers its commands through core's `registerCommand`. A refused name used to throw
  and skip the rest of `session.start`, losing the mod's other commands; it is now reported in a
  toast and the remaining commands still register.

### Added

- `pnpm smoke:live`: loads each mod with its dependencies into a headless Claude Code session in a
  throwaway repository, runs every command it registers, and fails when the hooks module did not
  load, a hook was skipped, or a command answered nothing. Commands answered by mods need no model
  call.

## 0.2.0 — production candidate

Hardening after the first full build. Verified by `pnpm check` (typecheck, build, lint, engine validation,
command-name checks, registry). Not yet exercised in a live session beyond load and hot reload.

### Fixed

- `task-orientation` used `/goal`, a built-in; its session hook was skipped. Commands are now `orient-*`.
- `change-planner` used `/plan` and `mission-control` used `/agents`: both built-ins. Now `/change-plan` and `/subagents`.
- `next-steps` registered `/next-steps` without a handler; it now answers.
- `evidence-gate` refused every commit when no evidence commands were configured. Without commands it now
  warns and says so; with commands it enforces `gateMode`.
- Command handlers that read files or run processes now report the failure instead of throwing.
- `cache-clock` countdown timer is cancelled on session end.

### Changed

- `command-guard` refuses shell commands that read or copy protected files (`cat .env`, `cp id_rsa …`).
- `turn-replay` keeps at most 60 lines of 200 characters per change, to bound state size.
- Validation fails if a command shadows a built-in, or a registered command has no handler.
- `pnpm check` runs the full release gate in order.
- Every native mod has a generated README and version 0.2.0.

### Known gaps

- No automated tests yet.
- TypeScript lint is off: typescript-eslint 8.74 does not support TypeScript 7.0.
- Built-in command list is best-effort; session refusal notices are the authority.
- Interpreter-based reads of secret files (`python -c open(...)`) are not detected.

## 0.1.0 — first build

- 40 native mods, shared core, tooling, presets, registry and marketplace.
- Vendored runtime plugins from agentic-sdlc-kit at commit 2094bac.
