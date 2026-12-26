# Ekspertiza Release Policy

This document defines the permanent, mandatory procedure and safety rules for all Ekspertiza releases. It complements `AGENTS.md`; if there is any doubt or conflict, stop and ask the user before building or publishing.

## 1. Purpose and invariants

1. `C:\Users\Mihic\Desktop\ekspertiza - work` is the development workspace and is **never** a release source.
2. `C:\Users\Mihic\Desktop\ekspertiza - release` is the **only** permitted source for building official release packages.
3. Every release must originate from an explicitly approved Git commit/tag whose exact identity is verified, not assumed.
4. There is no automatic copying or synchronization from `-work` to `-release`. Files are never manually copied from `-work` to substitute for a Git checkout.
5. Publishing requires explicit user approval after all checks pass.
6. Release packages must never include customer records, IndexedDB data, backups, private keys, local configuration, logs or real customer data.
7. A release build must never overwrite, modify or update the installed application (`C:\Users\Mihic\Desktop\Ekspertiza-Install`) or the legacy folder (`C:\Users\Mihic\Desktop\ekspertiza`).
8. Never overwrite an existing published GitHub Release or its assets.

## 2. Folder roles

| Path | Role | Allowed use |
|---|---|---|
| `C:\Users\Mihic\Desktop\ekspertiza - work` | Development workspace | Source edits, experiments, debugging, tests, documentation. Never build/publish releases from here. |
| `C:\Users\Mihic\Desktop\ekspertiza - release` | Clean release workspace | Clean Git checkout/worktree of an approved tag/commit. The only release build source. |
| `C:\Users\Mihic\Desktop\Ekspertiza-Install` | End-user installation | Runs the installed app. Never a development or release source. |
| `C:\Users\Mihic\Desktop\ekspertiza` | Legacy/old folder | Do not modify, move or delete unless explicitly requested. |

## 3. Establishing an approved source

Before creating or using a release workspace:

1. Confirm the user has explicitly approved the version/tag/commit to release.
2. Inspect Git status, branches, tags, commit history and remotes. Do not assume `main` is safe or approved.
3. Verify the remote tag/release exists and identify the exact commit hash it points to.
4. Confirm the commit contains all required build inputs: `version.json`, production web app files, `launcher/release.mjs`, `launcher/release-lib.mjs`, `launcher/TrustedPublicKey.cs` and the release configuration example.
5. If the exact official source commit cannot be established, **STOP** and report. Do not guess, copy files or build.

## 4. Preparing the release workspace

- If `C:\Users\Mihic\Desktop\ekspertiza - release` already exists, do not overwrite it; stop and report unless the user explicitly authorizes a specific handling plan.
- Prefer a separate Git worktree or clean clone/checkout of the approved tag/commit — never a manual copy of the development directory.
- Use `core.autocrlf=false` in the release clone so checked-out files match the committed Git blobs (LF line endings) and packages are reproducible.
- Example initial setup for an approved tag (run only when the target does not exist):
  ```powershell
  git clone -c core.autocrlf=false --branch vX.Y.Z --depth 1 `
    https://github.com/vlacar46/ekspertiza.git "C:\Users\Mihic\Desktop\ekspertiza - release"
  ```
- Leave the release workspace clean: no uncommitted changes, no untracked files, no local data or configuration.

## 5. Pre-build checklist (all mandatory)

Run these checks inside `C:\Users\Mihic\Desktop\ekspertiza - release` and record the results:

1. **Commit/tag identity**: `git rev-parse HEAD` equals the approved commit; `git describe --tags --exact-match` (or tag points-at HEAD) matches the approved release tag.
2. **Clean status**: `git status --porcelain` is empty (no modified, staged, untracked or ignored local artifacts). Ignored files such as local customer data must not exist in the workspace either.
3. **Version identity**: `version.json` has the approved `version`, `releaseId`, `releaseDate` and notes; `app` is `ekspertiza`.
4. **Builder and trust files**: `launcher/release.mjs`, `launcher/release-lib.mjs`, `launcher/TrustedPublicKey.cs` and `launcher/launcher.config.example.json` are present and match the approved commit.
5. **Signing key**: the private key is stored outside the repository/release workspace (currently `C:\Users\Mihic\Desktop\ekspertiza-phase3-keys\release-private-key.pem`) and is never printed, copied into the repo or packaged. `release.mjs` refuses keys inside the root; do not bypass that guard.
6. **Tests**: run the full required regression suite from the release workspace, including prior characterization/Phase 2 tests, Phase 3 launcher/shortcut/release tests, golden verification, fixture determinism and offline/service-worker checks as applicable. Do not release with failing tests.
7. **Content safety**: confirm no customer records, IndexedDB dumps, photos/signatures, backup JSON, `.db`/`.sqlite`/`.ldb`, `.pem`/`.key`/`.p12`/`.pfx`, `launcher.config.json`, `.env`, logs or local state files exist in the workspace. The release builder must collect only allowlisted production web files; still inspect the resulting archive.
8. **Installed app safety**: do not run the launcher, installer or updater during a release build, and do not read from or write to `Ekspertiza-Install`, legacy `ekspertiza`, or browser user-data folders.
9. **Explicit approval**: publishing (creating/updating GitHub Release, uploading assets) requires separate explicit user approval.

If any check fails, stop and report. Never weaken checks or skip tests to make a release happen.

## 6. Building a release package

Run the release builder **only from the release workspace**, using that workspace's `launcher/release.mjs` and an approved version/tag:

```powershell
Set-Location "C:\Users\Mihic\Desktop\ekspertiza - release"
node launcher/release.mjs `
  --root "C:\Users\Mihic\Desktop\ekspertiza - release" `
  --key "C:\Users\Mihic\Desktop\ekspertiza-phase3-keys\release-private-key.pem" `
  --base-url "https://github.com/vlacar46/ekspertiza/releases/download/vX.Y.Z" `
  --out "dist\releases\X.Y.Z"
```

Expected outputs in `dist\releases\X.Y.Z`:

- `Ekspertiza-X.Y.Z.zip` — production-only web application files.
- `latest.json` — signed-manifest source metadata.
- `latest.json.sig` — detached RSA PKCS#1 v1.5 SHA-256 signature (base64) over exact `latest.json` bytes.
- `release-info.json` — build record (version, releaseId, package hash/size, manifest hash, file count).

`dist/` is git-ignored and generated; never copy old `dist` contents from `-work`. Do not commit, tag or push as part of the release build unless the user explicitly requests and approves that Git operation.

## 7. Post-build verification (before publishing)

1. Verify `latest.json` signature with the production public key matching the public key embedded in `launcher/TrustedPublicKey.cs`.
2. Verify ZIP size and SHA-256 equal the values in `latest.json` and `release-info.json`.
3. Verify ZIP paths/extensions are safe; no forbidden trees (`tests/`, `launcher/`, `dist/`, `launcher-state/`, `__MACOSX/`, dotfiles), no private keys, no `launcher.config.json`, no customer data or local state.
4. Verify ZIP contains `version.json` with the approved version, required critical files (`index.html`, `version.json`, `js/app.js`, `js/storage.js`, `sw.js`, `style.css`) and that all local references in `index.html` resolve inside the ZIP.
5. Verify the package's app files match the approved commit's production files collected by `collectAppFiles` (no unexpected files or content differences).
6. Keep the private key out of logs, reports, screenshots and packages.

## 8. Publishing (explicit approval required)

Only after the user explicitly approves publishing:

1. Create or use the approved GitHub Release tag/version; upload `Ekspertiza-X.Y.Z.zip`, `latest.json` and `latest.json.sig` together.
2. Never overwrite existing published assets. If a mistake is found after publishing, stop and report; publish a new version instead.
3. Verify the public release URLs and asset hashes/sizes match the locally built files, and that the launcher's `UpdateManifestUrl` points to the stable `.../releases/latest/download/latest.json` feed.
4. Update the install/configuration only as a separate explicitly authorized task. A release build never modifies the installed application.

## 9. Forbidden content and data protection

Never place any of the following in a release workspace, release package or GitHub Release:

- Customer records, order data, real customer names/photos/signatures, test data copied from production
- IndexedDB dumps, browser profile data, backups/restore JSON, `fotografije`
- Private keys, certificates, `.pem`, `.key`, `.p12`, `.pfx`, `secrets/`
- Local configuration such as `launcher.config.json`, `.env*`, `StateDir` contents, logs
- Local databases (`*.db`, `*.sqlite*`, `*.ldb`), `launcher-state/`, `dist/` from development builds, `node_modules/`, `__pycache__/`

Note: the updater preserves customer data because it replaces only application files under the installed app root; release tooling must preserve the same guarantee by keeping packages application-only.

## 10. Release workspace lifecycle

- Treat `-release` as a disposable, clean, read-only build source. Do not edit source files inside it; make changes in `-work`, commit them, get approval, then create/fetch a clean checkout of the approved commit.
- Do not automatically sync `-release` with `-work` or `main`. Any move to a new approved commit/tag requires an explicit user-approved step and a fresh clean verification.
- Do not reuse `-release` as a runtime installation or launch it for daily work.

## 11. Stop conditions

Stop immediately and report to the user if any of these occur:

- Exact release commit/tag cannot be established or does not match the published release.
- `-release` already exists when preparing a new one, or cannot be created cleanly.
- Working tree is dirty or contains untracked/local files.
- Version/releaseId mismatch, failed tests, invalid signature/hash, or mismatch between package and commit.
- Signing key missing, inside the repository, or appears in a package/log.
- Any customer data, secret, local config or forbidden file is found in the workspace/package.
- Publishing requires approval that has not been explicitly given.

## 12. Current baseline (audit record)

- Published GitHub Release `v5.0.0` tag/commit: `fe1ccdf861d87f1c5cee8063eef0afca8a8c858d`.
- Baseline version: `5.0.0`, releaseId `2026.12.24-phase3`.
- Release workspace created from tag `v5.0.0` as an independent clean clone with `core.autocrlf=false`; Git status clean at creation.
- Published v5.0.0 assets are immutable. Note: the tag's committed files use LF line endings; the previously published v5.0.0 ZIP was built from development files where `data/editortekstova.html` and two line breaks in `README.txt` had CRLF. A future rebuild from the clean tag workspace therefore differs in those bytes unless line-ending handling is explicitly approved; this does not affect the tag as the authoritative source for future releases.

## 13. Windows code-signing decision and verification (Milestone C)

- **Decision (2026-12-26):** the Windows launcher, Camera Bridge and Setup EXEs remain **unsigned** for the current release line because no commercial OV/EV Authenticode certificate is procured or present in the project. This is an explicit, documented risk acceptance: SmartScreen/antivirus warnings may appear; testers must verify `SHA256SUMS.txt` before running setup.
- Never create/use a self-signed certificate or Android debug key as a substitute for a production Windows code-signing certificate and never claim an unsigned binary is signed.
- `camera/packaging/build-release.ps1` supports optional commercial signing with `-SignThumbprint <cert-sha1>` (certificate installed in the Windows certificate store) and optional `-SignToolPath` / `-TimestampUrl` (default `http://timestamp.digicert.com`). When a thumbprint is supplied, it signs and verifies the staged `EkspertizaLauncher.exe`, staged `EkspertizaCameraBridge.exe`, combined Setup and Bridge Setup with SHA-256 + RFC 3161 timestamping; any invalid/missing signature or failed timestamp check aborts the build.
- The build writes `CODE-SIGNING.json` into the release output with the decision, Authenticode status/signer/timestamp state for launcher, Bridge, combined installer and Bridge installer. If signing is required for a release, pass `-RequireCodeSignature`; the build then refuses to run without `-SignThumbprint`.
- **Release verification step:** inspect `CODE-SIGNING.json` and run `Get-AuthenticodeSignature` on `Ekspertiza-<ver>-Setup.exe` and `EkspertizaCameraBridge-<ver>-Setup.exe`:
  - Signed release: `Status` must be `Valid` for both installers (and staged EXEs signed), with trusted commercial signer and timestamp.
  - Unsigned release: `Status` must be `NotSigned`; `CODE-SIGNING.json` must record `unsigned-no-commercial-certificate`, and the release report must state that no commercial signing was performed. Any unexpected/mismatched signature state is a stop condition.
- When a commercial certificate is acquired, store it in the Windows certificate store or offline PFX outside the repository, sign installers/launcher/Bridge with timestamping, verify `Valid`, and update `UPUTSTVO-ZA-INSTALACIJU.txt` security notes. Never put certificate private keys, PFX passwords or PFX files in Git, staging, release packages or logs.
