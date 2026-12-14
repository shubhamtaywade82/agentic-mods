# Vendored Kit plugins

The four plugins in this directory — `sdlc-guard`, `secret-guard`,
`model-router`, `run-observer` — are **vendored artifacts of the Agentic SDLC
Kit**, synchronized into this marketplace as the authoritative Claude Code
distribution surface for them (ADR-ECO-003: the Kit owns their source; this
repository owns the marketplace and their Claude-specific UX).

They are **generated artifacts, never hand edits**:

- the exact Kit source commit is pinned in [`PROVENANCE.json`](PROVENANCE.json);
- every vendored file is recorded there with a `sha256:` snapshot;
- a CI check verifies the vendored copies against the pinned Kit source on
  every change and blocks the Mods release on any drift.

## Synchronisation contract

| Guarantee       | Mechanism                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Pinned release  | `PROVENANCE.json` `release` (a Kit release tag, e.g. `v2.2.0`) and `commit` (its 40-hex SHA); the tag must resolve to that commit       |
| Structure       | each plugin's file list equals the Kit's at the pinned commit, after exclusions; a missing or extra file is drift                       |
| Exclusions      | `tests`, `vitest.config.ts`, `package.json`, `tsconfig.json`, `tsconfig.test.json`, `.claude-plugin/types` stay Kit-side                |
| Content         | byte-identical to the Kit file at the pinned commit; no normalisation, so nothing here is restyled (`plugins/*/` is in .prettierignore) |
| Versions        | `plugin.json`, `capabilities.json` and the `.claude-plugin/marketplace.json` entry carry one version                                    |
| Local integrity | every vendored file matches its recorded sha256 snapshot, so a hand edit fails even before the Kit is consulted                         |
| Behaviour       | CI runs the Kit's own plugin test suites at the pinned release against these exact bytes (`vendored-sync.yml`, job `kit-tests`)         |
| Fail closed     | a tag that does not resolve, an API error or an unreadable file fails the check                                                         |

The check is [`scripts/sync-vendored-plugins.mjs`](../scripts/sync-vendored-plugins.mjs)
(logic in `scripts/lib/vendored-plugins.mjs`; zero npm dependencies; Node 22).
It reads the Kit through the GitHub API with `GH_TOKEN` (the default
`github.token` is enough, the Kit repository is public) or, with
`--source-dir <kit clone>`, from a local clone's git objects.

Its tests run in the release gate (`pnpm check:offline`, `pnpm test:vendored`):
`scripts/vendored-plugins.test.mjs` covers the drift check, and
`scripts/vendored-rules.test.ts` checks the 13 sdlc-guard and secret-guard
rules added in Kit v2.2.0 against the vendored copy.

## Where the check runs

- **Every PR touching `plugins/**`** or the check itself: `.github/workflows/vendored-sync.yml`
  (`sync` against the GitHub API, `kit-tests` against a Kit clone at the release)
- **The release gate**: the offline job of `.github/workflows/check.yml` runs
  the same check, so a drift blocks the whole release (plan E2 item 7)
- **Schedules**: the ecosystem governance audit on `engineering-workflows`
  verifies the pin is a real Kit commit (Kit-to-Mod provenance drift check)

## Updating the vendored plugins (deliberate, reviewable)

Never pull from `main` and never compare against "latest" (plan E2 item 6).
Vendor only a Kit **release**; a plugin update is a reviewable pull request:

```bash
# 1. Pick the Kit release tag to vendor (e.g. v2.3.0).
# 2. Move the pin and copy the files verbatim (GitHub, or --source-dir <kit clone>):
GH_TOKEN=<token> node scripts/sync-vendored-plugins.mjs --update v2.3.0
# 3. Regenerate the marketplace so it lists the new plugin versions:
pnpm registry
# 4. Re-run the check:
GH_TOKEN=<token> node scripts/sync-vendored-plugins.mjs
# 5. Open the PR: the diff of every changed file IS the vendoring review
```

`--update` resolves the tag to its commit, writes every shipped file byte for
byte, removes files the Kit no longer ships, and refreshes the snapshot. Do
not run a formatter on `plugins/*/`: a restyle is drift.

## Rollback

Revert the PR — `PROVENANCE.json` and the vendored files move together, so
the pin and content stay consistent.

## Supported Claude Code versions

The vendored plugin set is validated in CI against the declared Claude Code
matrix (`.github/workflows/check.yml`, `claude` job: minimum `2.1.330` plus
`latest`), including `claude plugin validate` for every vendored plugin via
`packages/tooling/validate-mods.mjs` (plan E2 item 5).
