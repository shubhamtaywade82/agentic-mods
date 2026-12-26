# agentic-mods

Claude Code mods for engineering work: safety guards, verification evidence, governance
checks, and delivery workflows. Each mod is an independent plugin built from one shared,
dependency-free core library.

**Status:** version 0.3.0, a production candidate. `pnpm check` runs the full release gate: strict
typecheck, bundle build, lint, the engine validator, command-name checks and the registry. All 49 native mods plus 4 vendored Kit plugins (53 registry entries)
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
`claude plugin uninstall <mod>@agentic-mods`. Claude Code leaves auto-update off for this marketplace
unless you turn it on under `/plugin`, Marketplaces. Coming from 0.2.0, read "Upgrading from 0.2.0" in
`CHANGELOG.md` first. Mods run with your permissions and are not sandboxed:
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
| python               | Python projects with dependency diffs and migrations.                                 | 13   |
| go                   | Go modules with dependency diffs.                                                     | 13   |
| rust                 | Cargo projects with dependency diffs.                                                 | 13   |
| rails                | Essential plus the Rails Flow Explorer impact pane, for Rails applications.           | 14   |
| dotnet               | .NET solutions with layer rules.                                                      | 13   |
| monorepo             | Many packages in one repository, with worktree collisions visible.                    | 15   |
| platform-engineering | Infrastructure-heavy work: migrations, releases and contract checks.                  | 16   |
| regulated            | Reviewed releases with an audit trail. Use enforce mode in .agentic-mods/config.json. | 27   |

Presets are lists in `presets/*.json`; each lists every mod it needs, dependencies included
(`pnpm registry` fails otherwise: `/plugin install` brings dependencies along, but a session started
with `--plugin-dir` loads only the folders it is given). They do not
enable anything by themselves: the person turns mods on.

## Mods (49 native + 4 vendored Kit plugins = 53 registry entries)

Terms used in this README. The counts in this section and in the introduction are checked
against `registry/native-mods.json` by the release gate (`packages/tooling/readme-counts.test.mjs`).

- **Native mod:** a mod built from source in this repository, under `mods/<name>`.
- **Vendored Kit plugin:** a runtime plugin copied byte for byte from an agentic-sdlc-kit release,
  under `plugins/<name>` and pinned in `plugins/PROVENANCE.json`. It is never edited here. See
  "Vendored plugins from agentic-sdlc-kit".
- **Integrated local mod:** one of the seven native mods listed under "Integrated local mods"
  below. They came from an earlier local mod collection and were added in one commit on
  2026-11-25. They are built, counted and installed like every other native mod.
- **Active mod:** a mod that a person has installed and turned on in Claude Code. Nothing in this
  repository is active by default. Presets only list mods to install.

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

**Workflows:** workflow-conductor (runs feature and bug-fix workflows via the Agentic SDLC Kit), tdd-conductor, regression-orchestrator, defect-protocol,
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
| `/workflow start\|status\|advance\|run\|route\|orchestrate`   | workflow-conductor      | run a delivery workflow                         |
| `/tdd-cycle red\|green\|refactor\|complete\|exception\|status` | tdd-conductor           | TDD cycle with behavioral RED                   |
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
    "required": ["build", "test", "lint", "typecheck"],
    "commands": { "test": [["npm", "test"]], "typecheck": [["npx", "tsc", "--noEmit"]] },
    "maxAgeMinutes": 30,
    "gateMode": "enforce",
    "strength": { "required": false }
  },
  "contract": { "mode": "warn" },
  "architecture": { "mode": "warn", "layers": [] },
  "firewall": { "mode": "warn" }
}
```

With `evidence.strength.required` set to `true`, a git commit, push or pull request is gated on the latest `/evidence-strength` run: it must be PASS, measured on the repository state it is checked against, and no older than `maxAgeMinutes`. A run that is incomplete, stale, or from a changed tree is refused with its reason. The mutation threshold belongs to the kit (`verification.strength` in the project profile). The gate always enforces: `gateMode` `warn` or `observe` in a repository is ignored, because a repository may tighten the gate and never loosen it. `maxAgeMinutes` may only lower the 30 minute default.

`firewall.mode` `warn`, the default, refuses what `enforce` refuses and also shows a notice. A
repository cannot set `observe`, so no setting lets a refused call through: list what you need
below, or turn the mod off.

What `mod-firewall` lets another mod reach or start beyond its grant is yours to list, in
`~/.claude/settings.json` or managed policy. A repository cannot add to it:

```json
{
  "pluginConfigs": {
    "mod-firewall@agentic-mods": {
      "options": { "allowHosts": [], "allowProcesses": ["git"], "allowEnv": [], "allowSockets": [] }
    }
  }
}
```

A repository's `evidence.commands`, `tdd.json`, `regression.json`, `compat.json` and
`observability.json` still let the mod that runs each of them use exactly what it declares.

Commands are argv arrays and run without a shell. Other state files live under `.agentic-mods/`
(see `docs/architecture.md`).

## Limits to know

- Evidence is only PASS after a configured command exits 0 under `/evidence run`. Observed tool
  output is never treated as a pass, because the engine's Bash result carries no exit code.
- With no evidence commands configured, git gates refuse. Configure `evidence.commands`.
- The commands that count as checks come from the repository's config, so a command that always
  succeeds passes. Trusted check commands have to come from the Kit, which has no setting for them yet.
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
`sdlc-guard`, `secret-guard`, `model-router` and `run-observer`. They are used as they are. Move
the pin with `node scripts/sync-vendored-plugins.mjs --update <vX.Y.Z>`, then `pnpm registry`. The presets use `sdlc-guard` and `secret-guard`
in place of `command-guard`. See `docs/architecture.md`.
