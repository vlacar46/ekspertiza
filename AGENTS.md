# AGENTS.md — Permanent Project Rules

These rules apply to every future task and session. Read `RELEASE-POLICY.md` before any release-related work.

## Folder separation (non-negotiable)

- `C:\Users\Mihic\Desktop\ekspertiza - work` — development workspace only.
  - Source changes, experiments, refactoring, debugging and unfinished features belong here.
  - This folder is **never** a release build source and must never be used directly to build or publish a GitHub Release.
- `C:\Users\Mihic\Desktop\ekspertiza - release` — dedicated clean release workspace.
  - The **only** permitted source for building official release packages.
  - Must be a clean Git checkout/worktree of an explicitly approved release version/tag/commit.
  - Never copy uncommitted development changes into it.
  - Never automatically synchronize or copy files from `-work` to `-release`.
- `C:\Users\Mihic\Desktop\Ekspertiza-Install` — end-user installation.
  - Not a development workspace and not a release build source.
  - Never overwrite it or run an update/install as part of a release build.
- `C:\Users\Mihic\Desktop\ekspertiza` — legacy/old folder. Do not modify, move or delete unless the user explicitly requests it.

## Release rules

- Every release must originate from an explicitly approved commit/tag. If the exact official source commit cannot be established, stop and report; do not guess.
- Publishing requires explicit user approval. Never publish unfinished, experimental or unapproved changes.
- Before building, verify in `-release`: clean Git status, approved commit/tag, `version.json`, tests, package contents and absence of customer data/secrets.
- Build, package and sign only from inside `-release` using its `launcher/release.mjs`.
- Release packages must never contain customer records, IndexedDB data, backups, private keys, local configuration (`launcher.config.json`, `.env`), logs, or real customer data.
- RSA private signing keys must remain outside the repository and release package. Never print, copy, commit or upload a private key.
- Never overwrite existing published release assets. Upload a new release's assets as a complete set after approval.
- If target release/install paths already exist when preparing a workspace, or any safety check fails, stop and report instead of overwriting.
- Do not start Phase 4, redesign the UI, change generators/database schema/goldens, or remove `x.bat` unless the user explicitly authorizes it.

## Current verified baseline

- Published release `v5.0.0` is tag/GitHub commit `fe1ccdf861d87f1c5cee8063eef0afca8a8c858d`.
- Installed app: `C:\Users\Mihic\Desktop\Ekspertiza-Install` (version `5.0.0`).
- Release workspace `-release` was created as a clean clone of tag `v5.0.0` with `core.autocrlf=false`.
