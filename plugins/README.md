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

| Guarantee       | Mechanism                                                                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pinned source   | `PROVENANCE.json` `commit` (40-hex Kit SHA)                                                                                                                                                                                                 |
| Structure       | the file list of each plugin must match the Kit source tree at the pin, after exclusions                                                                                                                                                    |
| Exclusions      | `tests`, `vitest.config.ts`, `package.json`, `tsconfig.json`, `.claude-plugin/types` stay Kit-side                                                                                                                                          |
| Content         | JSON compared semantically (deep equality); TypeScript and Markdown compared after normalising re-styleable trivia (whitespace, semicolons, commas, union pipes, grouping parens, table alignment) — see `normalisation` in PROVENANCE.json |
| Local integrity | every vendored file must match its recorded sha256 snapshot — a hand edit fails the check                                                                                                                                                   |

The comparison script is [`scripts/sync-vendored-plugins.mjs`](../scripts/sync-vendored-plugins.mjs)
(zero npm dependencies; plain Node >= 20 with `GH_TOKEN`, the default
`github.token` is sufficient — the Kit repository is public).

## Where the check runs

- **Every PR touching `plugins/**`**: `.github/workflows/vendored-sync.yml`
- **The release gate**: the offline job of `.github/workflows/check.yml` runs
  the same check, so a drift blocks the whole release (plan E2 item 7:
  publish the Mods release only after provenance validation passes)
- **Schedules**: the ecosystem governance audit on `engineering-workflows`
  verifies the pin is a real Kit commit (Kit-to-Mod provenance drift check)

## Updating the vendored plugins (deliberate, reviewable)

Never pull silently from `main` (plan E2 item 6). A plugin update is a
reviewable pull request:

```bash
# 1. Pick the Kit commit to vendor from (its full 40-hex SHA)
# 2. Move the pin and rewrite the vendored copies:
GH_TOKEN=<token> node scripts/sync-vendored-plugins.mjs --update <kit-commit-sha>
# 3. Run the marketplace's formatter on plugins/ if your style differs
# 4. Re-run the check locally:
GH_TOKEN=<token> node scripts/sync-vendored-plugins.mjs
# 5. Open the PR: the diff of every changed file IS the vendoring review
```

`--update` rewrites the vendored files from the new pin (JSON re-emitted,
text as-is), refreshes the `PROVENANCE.json` snapshot, and prints the
per-file change summary. The PR shows the exact content being absorbed.

## Rollback

Revert the PR — `PROVENANCE.json` and the vendored files move together, so
the pin and content stay consistent.

## Supported Claude Code versions

The vendored plugin set is validated in CI against the declared Claude Code
matrix (`.github/workflows/check.yml`, `claude` job: minimum `2.1.330` plus
`latest`), including `claude plugin validate` for every vendored plugin via
`packages/tooling/validate-mods.mjs` (plan E2 item 5).
