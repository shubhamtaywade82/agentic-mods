# agentic-mods

Claude Code mods for engineering work: safety guards, verification evidence, governance
checks, and delivery workflows. Each mod is an independent plugin built from one shared,
dependency-free core library.

**Status:** version 0.2.0, a production candidate. `pnpm check` runs the full release gate: strict
typecheck, bundle build, lint, the engine validator, command-name checks and the registry. All 47 mods
and the 4 vendored plugins pass `claude plugin validate` (Claude Code 2.1.332) and `claude plugin test`:
every mod has tests that run its commands and pass an ordinary tool call through, and guardian, trace,
verify, sdlc, pulse, design-patterns and mod-template have deeper behaviour tests. On every pull request and on pushes to `main`, GitHub Actions runs the offline release gate
(`pnpm check:offline`: build from source, fail on any drift between committed bundles or the registry and
their source, unit tests for `packages/core`, lint, validate, registry), then `scripts/check.sh`, then
`claude plugin validate` and `claude plugin test` on Claude Code 2.1.330 and latest
(`.github/workflows/check.yml`). The strict TypeScript typecheck needs engine declarations that only a
Claude Code session writes, so CI does not run it. `pnpm smoke:live` runs every command in a real headless
session; CI runs it on demand only. The approval dialog, panes and bands were checked by hand in an
interactive session before the visual redesign; the redesign itself is covered by render tests on the
terminal and desktop surfaces. See `CHANGELOG.md`.

## Install

Needs Claude Code 2.1.330 or later. The repository is a plugin marketplace: add it once, then install
any mod by name. A mod's dependencies are installed with it.

Inside Claude Code:

```
/plugin marketplace add shubhamtaywade82/agentic-mods
/plugin install engineering-cockpit@agentic-mods
```

From a shell:

```bash
claude plugin marketplace add shubhamtaywade82/agentic-mods
claude plugin install guardian@agentic-mods
```

A whole preset (see the table below), here `essential`:

```bash
claude plugin marketplace add shubhamtaywade82/agentic-mods
for mod in $(curl -fsSL https://raw.githubusercontent.com/shubhamtaywade82/agentic-mods/main/presets/essential.json | jq -r '.mods[]'); do
  claude plugin install "$mod@agentic-mods"
done
```

Mods load when the next session starts (or after `/reload-plugins`). Keep them current with
`claude plugin marketplace update agentic-mods` then `claude plugin update <mod>@agentic-mods`, and
remove one with
`claude plugin uninstall <mod>@agentic-mods`. Mods run with your permissions and are not sandboxed:
`claude plugin validate mods/<mod>` lists what a mod hooks and calls.

Try one without installing, from a clone:

```bash
git clone https://github.com/shubhamtaywade82/agentic-mods && cd agentic-mods
claude $(node packages/tooling/smoke-live.mjs --print-args mission-control trace)
```

## Development

```bash
pnpm install
pnpm types:sync      # copy the engine's declarations (needs the plugin-authoring skill loaded)
pnpm build           # bundle every mod into mods/<name>/hooks/register.js
pnpm validate        # claude plugin validate for every mod, plus the native-list check
pnpm deploy:dev      # copy built mods into the session's dev-mods folder
pnpm smoke:live      # load every mod in a headless Claude Code session and run its commands
```

## Presets

| Preset               | What it is for                                                                        | Mods |
| -------------------- | ------------------------------------------------------------------------------------- | ---- |
| essential            | Safety from sdlc-guard and secret-guard, plus verification and visibility.            | 13   |
| node-typescript      | Essential plus TypeScript test selection and import-layer checks.                     | 15   |
| frontend             | Node/TypeScript plus Markdown preview and the test boss.                              | 17   |
| backend              | Node/TypeScript plus schema, performance and dependency checks.                       | 15   |
| java-spring          | Maven or Gradle projects with layer rules and migrations.                             | 13   |
| python               | Python projects with pytest selection, dependency diffs and migrations.               | 13   |
| go                   | Go modules with test selection and dependency diffs.                                  | 13   |
| rust                 | Cargo projects with test selection and dependency diffs.                              | 13   |
| dotnet               | .NET solutions with test selection and layer rules.                                   | 13   |
| monorepo             | Many packages in one repository, with worktree collisions visible.                    | 15   |
| platform-engineering | Infrastructure-heavy work: migrations, releases and contract checks.                  | 16   |
| regulated            | Reviewed releases with an audit trail. Use enforce mode in .agentic-mods/config.json. | 27   |

Presets are lists in `presets/*.json`; each lists every mod it needs, dependencies included
(`pnpm registry` fails otherwise: `/plugin install` brings dependencies along, but a session started
with `--plugin-dir` loads only the folders it is given). They do not
enable anything by themselves: the person turns mods on.

## Mods (47)

**Safety and boundary:** command-guard (holds or refuses destructive commands, keeps secret files out
of edits and reads), mod-firewall (checks outbound requests and process launches by non-native mods),
incident-timeline (strict command profile while an incident is open).

**Visibility:** session-meter (context, cost, rate limits), cache-clock (estimated prompt-cache
lifetime), task-orientation (goal, task, blocker, next step), mission-control (subagent tree),
turn-replay (per-turn diffs), markdown-preview, switchboard (file collisions across sessions),
response-modes, next-steps.

**Verification and governance:** evidence-gate (runs configured checks, gates commit, push and PR),
change-contract, test-impact, review-tracker, pr-readiness, architecture-guard, migration-sentinel,
dependency-radar, performance-budget, debug-timeline, learning-ledger, worktree-orchestrator,
engineering-cockpit.

**Workflows:** workflow-conductor (runs feature, TDD, bug-fix, regression, refactoring, pull-request,
release, hotfix and incident workflows), tdd-conductor, regression-orchestrator, defect-protocol,
behavior-lock, contract-compatibility-guard, specification-guard, change-planner,
observability-verifier, release-conductor, ci-triage.

**Presentation:** boss-fight, code-pet, session-wrapped, commentary.

**Integrated local mods:** guardian (secret redaction and destructive-command approval), trace (run tree of
agents, tools and files), verify (run the declared checks and report pass or fail, without retries), pulse (tool-call and context
readout), sdlc (8-stage lifecycle commands), design-patterns (GoF pattern reference), mod-template
(starter to copy).

The full list, with the purpose of each mod, is in `registry/native-mods.json`.

## Commands (selection)

| Command                                                       | Mod                     | What it does                                    |
| ------------------------------------------------------------- | ----------------------- | ----------------------------------------------- |
| `/guard`                                                      | command-guard           | settings, config problems, blocks this session  |
| `/evidence run [check]`, `/evidence`                          | evidence-gate           | run configured checks, show verdicts            |
| `/contract set\|allow\|forbid\|mode\|show`                    | change-contract         | scope for the change                            |
| `/impact`                                                     | test-impact             | tests the working tree reaches                  |
| `/finding add\|set\|list`                                     | review-tracker          | review findings and lifecycle                   |
| `/pr-ready [description]`                                     | pr-readiness            | readiness verdict, drafted verification section |
| `/workflow start\|status\|advance\|defer\|cancel`             | workflow-conductor      | run a delivery workflow                         |
| `/tdd-cycle red\|green\|refactor\|complete <test>`            | tdd-conductor           | TDD cycle with behavioral RED                   |
| `/regression assess\|run`                                     | regression-orchestrator | risk scope and its checks                       |
| `/release-gate check`                                         | release-conductor       | release readiness checklist                     |
| `/trace-tree`, `/trace-summary`                               | trace                   | execution tree of agents and tools              |
| `/incident open\|event\|mitigate\|recover\|close\|postmortem` | incident-timeline       | incident record                                 |
| `/agentic status\|doctor\|privacy`                            | engineering-cockpit     | overall state and config health                 |

## Configuration

Per repository, in `.agentic-mods/config.json`. Every field is optional; invalid fields are reported
and their defaults used.

```json
{
  "guard": { "confirmTier": "button" },
  "evidence": {
    "required": ["build", "test", "strength", "lint", "typecheck"],
    "commands": { "test": [["npm", "test"]], "typecheck": [["npx", "tsc", "--noEmit"]] },
    "strength": { "enabled": true, "threshold": 60, "budgetMs": 120000, "scope": "diff" },
    "maxAgeMinutes": 30,
    "gateMode": "enforce",
    "strength": { "required": false }
  },
  "contract": { "mode": "warn" },
  "architecture": { "mode": "warn", "layers": [] },
  "firewall": { "mode": "warn", "allowHosts": [], "allowProcesses": ["git"] }
}
```

With `evidence.strength.required` set to `true`, a git commit, push or pull request is gated on the latest `/evidence-strength` run: it must be PASS, measured on the repository state it is checked against, and no older than `maxAgeMinutes`. A run that is incomplete, stale, or from a changed tree is refused with its reason. The mutation threshold belongs to the kit (`verification.strength` in the project profile). `gateMode` applies as it does to the checks: `warn` shows the reason and never refuses.

Commands are argv arrays and run without a shell. Other state files live under `.agentic-mods/`
(see `docs/architecture.md`).

### Strength evidence (mutation score)

`evidence.strength` adds an optional mutation-score verdict to the evidence chain, after the
test check. It runs the stack's mutation tool under a hard `budgetMs` — StrykerJS for node
projects (it must be a declared devDependency), mutmut for python (declared in pyproject or
requirements), mutant for ruby (in the Gemfile), go-mutesting/gremlins for go, cargo-mutants
for rust; `evidence.commands.strength` overrides detection with a declared argv. `scope: diff`
mutates only the changed source files (the tools that support file selection get them; the
others run the full target set and the summary says so). `gateMode: enforce` blocks git gates
below `threshold`; `warn` logs only. With the section disabled the chain is unchanged, and a
`required` list that names `strength` without enabling it is reported and skipped — never a
gate that cannot pass.

## Limits to know

- Evidence is only PASS after a configured command exits 0 under `/evidence run`. Observed tool
  output is never treated as a pass, because the engine's Bash result carries no exit code.
- The mutation score is a PROXY, not proof: it measures how many generated mutants the suite
  killed on that run, with that tool. A strength run that exceeds its budget, that cannot
  launch, or whose output cannot be parsed is recorded `incomplete` — the score is UNKNOWN,
  never silently 0 and never silently skipped.
- `scope: diff` mutates only the changed files. A cross-file escape — a mutant in file A
  caught only by a test of file B — can be missed when B is outside the diff.
- Mutation tools are never auto-installed. A stack whose tool is not declared records
  `incomplete` and tells you to declare `evidence.commands.strength`.
- With no evidence commands configured, git gates warn instead of blocking. Configure `evidence.commands`
  and the gate enforces `gateMode`.
- Completion of a turn cannot be blocked. Gates attach to git commit, push and PR creation instead.
- Architecture and migration checks read the text of an edit. For an Edit that is only the new text,
  a violation that spans the edit boundary can be missed.
- Behavior lock reads exports as text. It does not resolve types.
- Third-party mods named in planning notes were not used. See `registry/external-mods.json`.

## Development

See `docs/mod-development.md` for the rules that the engine enforces and the checks in this repo.
Security reports: `SECURITY.md`.

## Vendored plugins from agentic-sdlc-kit

Four runtime plugins come from `shubhamtaywade82/agentic-sdlc-kit`, pinned in `plugins/PROVENANCE.json`:
`sdlc-guard`, `secret-guard`, `model-router` and `run-observer`. They are used as they are. Sync
with `node packages/tooling/sync-sdlc-kit.mjs <clone>`. The presets use `sdlc-guard` and `secret-guard`
in place of `command-guard`. See `docs/architecture.md`.
