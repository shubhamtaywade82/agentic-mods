# Architecture

## Layers

```
packages/core        pure TypeScript, no runtime dependencies; bundled into every mod
packages/tooling     Node scripts: engine declarations, typecheck, build, validate, deploy, registry
mods/<name>/         one plugin per mod: manifest, hooks manifest, source, bundled hooks module
presets/             lists of mods per repository type
registry/            generated catalogue, unverified third-party list, compatibility record
```

A mod can import only its own files and the `claude-code` module. Shared logic therefore lives in
`packages/core` and is inlined by esbuild at build time. The build fails if any other import remains.

## State

Mods share values in three ways.

- `$.state` through atoms. The owning mod declares each published value in its `types/index.d.ts`
  under `PluginState`. Other mods read it by the same `{ plugin, key }` reference and list the owner
  under `dependencies`. Current publishers: evidence-gate, change-contract, test-impact,
  review-tracker, architecture-guard, migration-sentinel, dependency-radar, performance-budget,
  incident-timeline, and the gate mods (`gate` key: specification-guard, change-planner,
  regression-orchestrator, tdd-conductor, defect-protocol, behavior-lock,
  contract-compatibility-guard, observability-verifier, release-conductor).
- `$.store`, kept per plugin across sessions (session counters, the TDD phase, the active workflow run).
- Files under `.agentic-mods/`, written only through `stateRelativePath`:
  `config.json` (read), `contract.json`, `findings.json`, `ledger.json`, `plan.json`,
  `tdd.json` (read), `regression.json` (read), `compat.json` (read), `observability.json` (read),
  `budgets.json` (read), `release.json` (read), `architecture-baseline.json`, `behavior/<name>.json`,
  `tasks/<task>/…`, `incidents/…`, `audit/…`.

## Workflow model

The kit owns each run, its phases and its evidence. `workflow-conductor` asks the kit for the next
action and runs the phase command the kit names. A phase passes only when the kit's evidence gate
says so. A kit run has no deferrals.

## Decisions that shaped the design

- **Evidence comes from runs, not observation.** The engine's Bash result type declares only
  `stdout` and `stderr`. `evidence-gate` runs configured argv itself and reads the exit code.
- **Gates attach to actions.** A turn's completion cannot be refused, so the gate sits on
  `git commit`, `git push` and `gh pr create`.
- **Fail closed.** Guards register `.catch` handlers that deny when a judgement does not complete.
- **A mod's name buys a fixed grant, not a pass.** The firewall checks every mod. One of this
  repository may start only the commands `GRANTS` lists for it, and may write shared state.
- **Readiness has one definition.** `assessReadiness` in core is used by pr-readiness,
  release-conductor and the cockpit.

## agentic-sdlc-kit integration

The sibling repository `shubhamtaywade82/agentic-sdlc-kit` is the runtime-independent SDLC engine.
This repository is the Claude Code distribution and UX layer. Dependency direction: the kit never
depends on this repository.

What is vendored today (`plugins/`, pinned in `plugins/PROVENANCE.json`, synced by
`scripts/sync-vendored-plugins.mjs --update <vX.Y.Z>`):

- `sdlc-guard` — destructive-command governance (fail-closed approval).
- `secret-guard` — secret detection in writes, staged diffs and tool output.
- `model-router` — suggest-only model and effort routing for subagents.
- `run-observer` — bounded run telemetry, stored locally.

These are real Claude Code function-hook mods built against the same engine declarations. They pass
`claude plugin validate`. Their tests are kept in the kit repository and are not run here.

What is not yet shared:

- The repository does not import the kit's workflow and planning engines. `workflow-conductor`
  drives them through the kit CLI instead. It runs `feature-development` and `bug-fix` as kit runs:
  the kit decides what is next, the mod keeps only the run pointer, and it refuses without a kit. For
  any other work kind, `/workflow route` and `/workflow orchestrate` hand the request to the kit's
  universal work route and orchestration (`kit work route`, `kit work orchestrate`, Kit 2.14.0 or
  later). Gate 2 (#49) is still open for the governance that has not moved to kit
  contracts yet.
- The TDD write gate is the kit's: `tdd-conductor` stores the phase and asks the kit for the
  transition (Kit ADR-0051) and, with a kit that ships it, for the write verdict (Kit ADR-0052): with
  no cycle in progress a production write is advised, not refused, unless a kit feature or fix run
  is active or strictness is `lockdown`. Strictness and the active-run answer come from
  `kit tdd-gate status` (Kit 2.15.0 or later); `.agentic-mods/tdd.json` strictness is deprecated and
  can only tighten it. A capable kit that fails to answer blocks production writes. With an older kit
  the previous rule (RED or REFACTOR first) applies. `/tdd-cycle status` says which rule is in force.
- The kit's `mod-sdk` helper names differ from the planning notes (there is no `defineMod`); any
  bridge must use the names the package actually exports.

Overlap decision: `sdlc-guard` and `secret-guard` replace `command-guard` in every preset, because
two mods gating the same Bash calls would ask the person twice. `command-guard` remains in the repo
for repositories that do not install the kit's plugins.
