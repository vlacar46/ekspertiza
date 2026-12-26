# Ekspertiza v5.4.0 - Final Implementation Report (P1-P6)

Date: 2026-12-26
Status: Implementation and local verification complete; release publishing/staging from an approved commit is **NOT** performed (no commit/tag/push/GitHub Release/install).

## 1. Version and scope
- Version metadata: `version.json` -> version `5.4.0`, releaseId `2026.12.26-retention-archives`, releaseDate `2026-12-26`.
- Launcher version: `LauncherInfo.LauncherVersion = "5.4.0"`.
- Service worker cache: `ekspertiza-v67-20261226-v5.4.0-retention-archives` (all new `storage/*.js` and `ui/archives.js` added to `ASSETS`; cache expectation in `tests/phase3/webview2-cases.mjs` updated for the version bump).
- Compatibility: legacy v5.3.1 flow remains default unless `ArchiveV54: true` / `--archive-v54` / `--archive-dir` enables the v5.4 archive service. Release configuration example now sets `"ArchiveV54": true`.
- No customer data, IndexedDB data, production backup folders, installed app (`C:\Users\Mihic\Desktop\Ekspertiza-Install`) or `C:\Users\Mihic\Desktop\ekspertiza` legacy folder were modified. All tests used synthetic data and isolated temp directories/ports.

## 2. Implemented features (P1-P5)
### P1 - `.ekpz` container, manifest schema 1, streaming core
- `launcher/ArchiveService.cs`: custom streaming ZIP writer (STORE + Deflate `CompressionLevel.Optimal`, data descriptors, UTF-8 flag, ZIP64 central directory/EOCD locator, small-entry Store fallback), raw ZIP central-directory inspector with security limits (allowlist paths, methods 0/8, encryption/flag/attribute rejection, duplicates, ratio/zip-bomb/size/entry count limits, ZIP64), streaming entry API, strict JSON validation (depth 256, number length 255, duplicate keys, strict UTF-8/no BOM), manifest/payload integrity hashing, full semantic validation of `full-backup` and `annual-archive`, atomic temp->final move, preflight free-space reserve, cancellation, audit log, index.
- `storage/archives.js` + `js/storage.js`: bounded-memory IndexedDB streaming readers and KV/photo chunk builders.
- See `docs/releases/v5.4.0/PHASE-1-REPORT.md`.

### P2 - Scheduler, categories, rotation, backups
- Scheduler slots (local daily / ISO weekly / monthly / annual), one backup per due slot, no backfill, missed slots recorded and audited, idempotent recovery of existing valid current-slot files, retries.
- Categories: daily metadata-only (keep 30), weekly photos (4), monthly photos (12), annual photos (5-year expiry), manual/safety photos (never auto-rotated); rotation only after validated/indexed archive, per category, delete failures audited without losing new backup; legacy `.json` untouched.
- Launcher-side pending backup request delivery via `/api/backup/next` (`archiveRequest`), JS agent streaming protocol (`ui/backup-agent.js`), manual/safety requests, security token/Host/Origin checks, progress/cancel (`Prekini backup` launcher button, Settings cancel button), preflight disk space.
- In-page legacy concurrency fix: in-page auto backup suppressed when launcher backup agent is active; legacy in-page retention trims only `kind:'auto'` (manual/safety/import preserved).
- Status/settings API (`/api/archive/status`, `/api/archive/settings`), additive v5.4 settings/state in `backup-settings.json` / `backup-state.json`.
- See `docs/releases/v5.4.0/PHASE-2-REPORT.md`.

### P3 - Annual archive, rollover, ARHIVA UI, history
- `storage/annual.js`: deterministic `orderYear`, done/ambiguous/open rules, canonical `planHash`, preview, first-rollover preview+confirm, decline without changes, automatic later rollovers with notifications/audit, planHash race abort, streaming annual-archive creation (order shards <=250 orders/8 MiB, external photo entries/parts when needed, PII-minimal summary), two-phase IDB deletion with journal/recovery, immutable `-pNN` parts, `restoredKeys` skip + explicit "Arhiviraj ponovo".
- Launcher rollover journal `archive-op-journal.json`, rollover status/complete/declined endpoints/audits, archive index `orderKeys`.
- ARHIVA dialog (`ui/archives.js`), dashboard year filter + “Vraćeni iz arhive” filter + archive row tag, restored keys list/warnings, restored history cap removal (`HIST_MAX` slice removed) with 45,000/50,000 warnings.
- See `docs/releases/v5.4.0/PHASE-3-REPORT.md`.

### P4 - Restore and merge
- Launcher `/api/archive/restore/verify`, `/api/archive/restore/entry` (streamed entry bytes), `/api/archive/restore/event`, `/api/archive/import-file` external `.ekpz` upload.
- `storage/restore.js`: full `.ekpz` restore (streamed entries), legacy v5 JSON restore via new engine, mandatory safety backup before apply, restore journal/recovery, D-04 (`photosIncluded:false` replaces `podaci`, leaves `fotografije` untouched), D-22 (new engine does not create `import-*`), cancellation; single-order restore and annual MERGE across parts with conflict reasons, default skip, explicit overwrite only, idempotent re-merge, `restoredKeys` updates, immutable archives, no replace-archive mode.
- UI: `.ekpz` file-picker restore, ARHIVA per-backup restore and per-year MERGE preview with explicit per-conflict overwrite checkboxes.
- See `docs/releases/v5.4.0/PHASE-4-REPORT.md`.

### P5 - Expiry, permanent retention, export/delete, audit
- Expiry formula local Jan 1 `(Y + years + 1)`, default 5 years; `permanentRetention` / manual/safety permanent; statuses active/expired/permanent/missing/corrupt; EXPIRED never auto-deleted.
- `/api/archive/expiry-report` (deep verify on demand), `/api/archive/export` (streamed copy with identical SHA, original retained, `archive-exported` audit), `/api/archive/delete` (explicit confirmation, separate permanent confirmation, requested/confirmed/failed audit, no silent success on missing/locked file).
- UI warnings in dashboard banner, ARHIVA dialog/list, Settings summary and launcher card; ARHIVA export/delete buttons and retention years/permanent controls persisted via settings.
- See `docs/releases/v5.4.0/PHASE-5-REPORT.md`.

## 3. Verification results
- New v5.4 test suite (`node --test --test-concurrency=1 tests/phase5/*.test.mjs`): **20/20 PASS** (P1 5, P2 7, P3 2, P4 4, P5 2), duration ~300 s.
- Golden outputs: `node tests/golden/capture.mjs --verify` -> **16/16 PASS**.
- Fixture determinism: `node tests/fixtures/generate-fixtures.mjs --check` -> **PASS**.
- Existing regression suite (113 tests): see section 4.
- Phase 1 compression benchmarks (`docs/architecture/COMPRESSION-BENCHMARK-v5.4.0.md`, `net48-compression-benchmark-results-v5.4.0.json`): 23 corpus x 3 methods + streaming probes round-trip SHA-256 PASS; JSON 10k metadata reduce to ~9.5-9.6%; base64 JPEG JSON ~75.6%; Store fallback for JPEG/PNG/PDF/DOCX/random; .NET 4.8 `CompressionLevel.Optimal` used.

## 4. Existing regression suite result
All tests run sequentially with `--test-concurrency=1` using synthetic data and isolated temp dirs/ports:
- **G1** (`tests/characterization/*.test.mjs tests/phase2/*.test.mjs tests/ux/ux-regression.test.mjs tests/phase3/shortcuts.test.mjs`): **48/48 PASS** (after `settings/settings-transfer.js` was updated to remove the last `HIST_MAX` reference; first run showed 47/48 and the fixed group was rerun completely).
- **G2** (`tests/phase3/launcher.test.mjs tests/phase3/release.test.mjs`): **26/26 PASS** (one transient large-migration upload flake in an intermediate run passed on isolated rerun and on a complete clean G2 rerun).
- **G3** (`tests/phase4/launcher-hotfix.test.mjs tests/phase4/launcher-backup.test.mjs tests/phase4/launcher-hardening.test.mjs tests/phase4/launcher-milestone-c.test.mjs`): **28/28 PASS** (after preserving the `backup API` wording in `x.bat`, adding `camera/packaging/Ekspertiza-5.4.0.iss`, and updating packaging version references to 5.4.0; full G3 rerun passed).
- **G4** (`tests/phase4/camera-page.test.mjs tests/phase4/launcher-bridge-e2e.test.mjs tests/phase4/webview2-camera.test.mjs`): **11/11 PASS** (complete rerun).
- **Total regression: 113/113 PASS**.
- **New v5.4 tests: 20/20 PASS**.
- **Golden: 16/16 PASS**; **Fixtures: 4/4 datasets PASS**.

Flake note: one intermediate G2 run hit the existing large-migration test with `pendingBytes=0`; the same test passed alone (`payload=29,287,291 B`) and the complete G2 rerun passed 26/26 with no code changes between the flake and the successful reruns.

## 5. Release staging readiness (without publishing)
- Dry-run `collectAppFiles` from `launcher/release-lib.mjs` (read-only): 88 production files; new production files included (`storage/archives.js`, `storage/annual.js`, `storage/restore.js`, `storage/expiry.js`, `ui/archives.js`), `version.json` is 5.4.0, no forbidden files (`tests/`, `launcher/`, private keys/config/logs/db) selected.
- Packaged release readiness re-checked: `camera/packaging/Ekspertiza-5.4.0.iss` created from the current installer spec with version 5.4.0 and releaseId `2026.12.26-retention-archives`; packaging scripts/README/UPUTSTVO updated to 5.4.0 (Bridge remains 1.1.0). No installer was built/executed here.
- `C:\Users\Mihic\Desktop\ekspertiza - release` was **not modified or used** for building; it must only be prepared from an explicitly approved clean commit/tag per `RELEASE-POLICY.md`.
- Current `-work` tree contains uncommitted changes by design (implementation phase); there is no approved release commit/tag yet, therefore no release package, signature, tag, push or GitHub Release was created.
- Next required step: separate explicit user approval to commit the approved state, then follow `RELEASE-POLICY.md` to prepare/build/sign/verify/publish from `-release` (or a fresh clean approved checkout), and only then install/update.

## 6. Risks / limitations
- Full `.ekpz` restore reconstructs the logical kv/photos snapshot in JS memory during the atomic IndexedDB apply; streamed entry transport avoids loading the whole ZIP, but very large full snapshots still have JS-heap proportional cost. Annual MERGE processes bundles in memory for conflict planning.
- Annual rollover automatic preview appears for any old done orders present at app-ready when v5.4 launcher is active; legacy mode is gated by v5.4 launcher status check.
- Settings/launcher UI summary/controls are implemented without new visual regression review beyond automated API/UI tests; launcher GUI was built and unit/regression-tested but not visually inspected in this phase.
- EXPIRED archives are intentionally kept until explicit delete; users must use ARHIVA export/delete to reclaim space.
- Unsigned Windows binaries/code-signing policy remains unchanged from baseline.

## 7. Changed/added files (working tree, uncommitted)
- Added: `launcher/ArchiveService.cs`, `storage/archives.js`, `storage/annual.js`, `storage/restore.js`, `storage/expiry.js`, `ui/archives.js`, `camera/packaging/Ekspertiza-5.4.0.iss`, `tests/phase5/*`, `docs/releases/v5.4.0/PHASE-*-REPORT.md`, `docs/releases/v5.4.0/FINAL-REPORT.md`, `docs/architecture/*` (Phase 0/1 docs, untracked from earlier approved design work).
- Modified: `README.md`, `README.txt`, `index.html`, `sw.js`, `version.json`, `x.bat`, `js/app.js`, `js/storage.js`, `orders/order-store.js`, `settings/settings-transfer.js`, `storage/backups.js`, `ui/backup-agent.js`, `ui/dashboard.js`, `launcher/ArchiveService.cs` (new), `launcher/BackupService.cs`, `launcher/LauncherApp.cs`, `launcher/LauncherCore.cs`, `launcher/Models.cs`, `launcher/Program.cs`, `launcher/build.ps1`, `launcher/launcher.config.example.json`, `launcher/bin/EkspertizaLauncher.exe` (rebuilt), `camera/packaging/*` version references, `tests/phase3/webview2-cases.mjs` (service-worker cache name expectation for 5.4.0), `tests/phase5/helpers/archive-test-helpers.mjs`.
- Untracked pre-existing report `RELEASE-v5.3.1-REPORT.md` left untouched.

## 8. Scope confirmation
No commit, tag, push, GitHub Release, package publication, or installation/update was performed. Installed app and production/customer data were untouched. A separate explicit user approval is required before any commit/tag/push/release/install work.
