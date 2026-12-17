# Mod Capability Manifest

Status: proposed contract (2026-12-17). Not yet enforced by the registry validator.

Every Mod must declare the capabilities it requires in a `.claude-plugin/capabilities.json` (or
equivalent manifest) before installation. A Mod must never gain broad capabilities merely because
it is installed as part of a large preset.

## Schema

```yaml
name: production-guard

capabilities:
  filesystem:
    read: [".ai-kit/**", "docs/**"]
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
  level: reviewed          # reviewed | unreviewed | trusted
  provenance_required: true
```

## Rules

- `filesystem.write` defaults to `[]`; any write scope must be explicit and minimal.
- `process.execute: true` requires `trust.level: trusted` and human approval at install time.
- `network.access: true` requires documented endpoints and is forbidden for safety Mods.
- Safety Mods (`command-guard`, `secret-guard`, `mod-firewall`) must declare `trust.level: trusted`.
- Vendored Kit plugins (see `plugins/PROVENANCE.json`) carry their own capabilities manifests
  pinned by provenance hash; drift is detected by `scripts/sync-vendored-plugins.mjs`.

## Machine validation (planned)

The registry validator (`pnpm registry`) should reject any Mod lacking a valid manifest and
should fail CI when a manifest's declared capabilities exceed the Mod's observed hook usage.
