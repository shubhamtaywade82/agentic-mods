# Mod Capability Manifest

Status: `capabilities` is enforced against each mod's built bundle, and so is the rule for mods that
start programs (2026-12-26). The other trust and approval rules below are still a proposal (2026-12-17).

Every Mod must declare the capabilities it requires in a `.claude-plugin/capabilities.json` (or
equivalent manifest) before installation. A Mod must never gain broad capabilities merely because
it is installed as part of a large preset.

## Schema

```yaml
name: production-guard

capabilities:
  filesystem:
    read: ['.ai-kit/**', 'docs/**']
    write: []

  process:
    execute: false

  network:
    access: false

  hooks:
    - tool.call
    - tool.check

permissions:
  approval_required:
    - production_mutation

trust:
  level: reviewed # reviewed | unreviewed | trusted
  provenance_required: true
```

## Rules

- `filesystem.write` defaults to `[]`; any write scope must be explicit and minimal.
- `process.execute: true` requires `trust.level: reviewed` or `trusted`, and an entry in `GRANTS`
  (`packages/core/src/launch-policy.ts`) that lists the exact commands the mod may start.
- `network.access: true` requires documented endpoints and is forbidden for safety Mods.
- Safety Mods (`command-guard`, `secret-guard`, `mod-firewall`) must declare `trust.level: trusted`.
- Vendored Kit plugins (see `plugins/PROVENANCE.json`) carry their own capabilities manifests
  pinned by provenance hash; drift is detected by `scripts/sync-vendored-plugins.mjs`.

## Machine validation

`node scripts/validate-capabilities.mjs` (part of `pnpm check`) fails when a mod's `capabilities`
differ from what `hooks/register.js` does: the events it hooks, whether it reads or writes files,
starts processes or reaches the network. After a change, run `pnpm build` and then
`node scripts/validate-capabilities.mjs --write`. Paths are not proven: `read` is the repository and
`write` is `.agentic-mods/**` when the bundle uses them.

Mods that start programs stay at `reviewed` by the maintainer's decision (2026-12-26). The grant, not
the trust level, is what limits them: `mod-firewall` refuses any other command, unless you allow it in
your own Claude settings. `packages/tooling/capability-manifests.test.mjs` fails when a mod starts
programs without a grant.

Accepted risk: the firewall goes by a plugin's name and does not see which marketplace it came from. A
plugin that copies a mod's name gets that mod's grant and may write the mods' shared state under
`.agentic-mods/`. It gets no other command, and it cannot write the files that configure the mods.
