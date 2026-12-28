# AGENTS.md

## Backups

- Exported backups always include the extension version from
  `errata/manifest.json` in the `appVersion` field of `errata-backup.json`.
  Keep this separate from the numeric schema `version` field.
- When importing a `.zip` or `.gz` backup that has no `appVersion`, read it as
  `0.1.16`.
- Whenever a change makes the zip backup format not downwards compatible, the
  agent must explicitly inform the user.
