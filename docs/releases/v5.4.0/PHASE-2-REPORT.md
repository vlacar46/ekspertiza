# Phase 2 Report - Scheduler, categories, rotation, streaming backups (v5.4.0)

Date: 2026-12-26
Scope: P2 only (scheduled/manual/safety `.ekpz` backups, retention, UI summary/progress/cancel); no commit/tag/release/install.

## Delivered
- Launcher scheduler in `ArchiveService.cs`:
  - local slots: daily `YYYY-MM-DD`, ISO weekly `YYYY-Www` (Thursday rule), monthly `YYYY-MM`, annual `YYYY`; fixed clock test hook `--archive-now`;
  - due check only for current slot, no backfill; `missedSlots` + `slots-missed` audit; existing valid backup for slot recovery (no duplicate); invalid existing files are not trusted;
  - one backup per due slot sequentially; retries with `backup-retry-seconds`/`archive-retry-seconds`; single-flight; app-ready/session + external-mode guards;
  - categories/photos policy: daily metadata-only (keep 30), weekly photos (keep 4), monthly photos (keep 12), annual photos (5 years/expiry), manual/safety photos, never auto-rotated;
  - rotation only after new archive validated/indexed, per category, oldest by `(slot, createdAt, fileName)`, keep errors logged/audited without blocking new backup; only category files in active backup dir; legacy `.json`/manual/safety untouched;
  - manual/safety API via `BackupService.RequestBackupAsync` -> `ArchiveService.RequestManualBackupAsync` (pending request delivered through `/api/backup/next`, `requestId` bound to `begin`, TCS completion/failure); safety preflight directory/free space;
  - additive v5.4 settings (`categories`, `retention`) and state (`categories`, `rollover`) persisted in `backup-settings.json` / `backup-state.json` while preserving legacy keys; `/api/archive/status` and `/api/archive/settings` endpoints; `/api/archive/operation` progress/cancel; launcher `CancelActiveOperationForUi`.
- `ui/backup-agent.js`: executes `archiveRequest` (`engine: ekpz-v54`) by streaming `payload/format.json`, kv chunks, photos batches/parts, meta, finish; failure cancel/error reporting; launcher availability tracking (`launcherActive`).
- `storage/backups.js` + Settings UI: v5.4 status summary with category counts/keep/expiry warnings, launcher manual button when launcher active, cancel button for active operation, legacy/offline fallback clearly labelled.
- `js/storage.js`: in-page auto backup suppressed when launcher backup agent active; legacy in-page retention rotates only `kind:'auto'` (max 12), preserving `manual`/`safety`/`import`.
- `LauncherApp.cs`: v5.4 summary line, in-progress/cancel (`Prekini backup`), error/warning display, settings dialog text for `.ekpz` categories.
- `index.html`, `js/app.js`, `sw.js`: Settings summary/cancel wiring, v5.4 description; x.bat notice clarified (no `.ekpz`/ARHIVA offline, legacy JSON remains).

## Tests executed
Command: `node --test --test-concurrency=1 tests/phase5/p2-scheduler.test.mjs`
Result: **7/7 PASS**:
- daily/weekly/monthly/annual scheduled backups: filenames, manifest category/slot/year, photos policy, retention expiry, index/state/audit, API verify, Settings summary;
- ISO weekly/daily/monthly slot boundary dates (2025-12-29, 2026-01-01/04/05, 2024-12-30, 2020-12-31/W53);
- manual and safety backups via `/api/backup/request` (photos, permanent retention, no lastSlot change, no rotation, disk-full preflight);
- in-page suppression when launcher active; legacy retention only trims auto (manual/safety/import intact);
- rotation keep=30/keep=1, manual/safety/legacy untouched, failed/canceled backup never rotates, settings API validation/persistence;
- recovery of existing valid current-slot file without duplicate; missed daily slots recorded without backfill;
- Settings summary UI + `#bkNow` creates launcher manual `.ekpz`, cancel hidden idle.

Combined P1+P2 verification after changes: 11/11 tests PASS.

## Risks / notes
- Rotation deletion failures are audited and leave index consistent but may temporarily exceed keep if a file is locked (documented policy).
- Manual/safety request timeout aborts active operation; rare race covered by single-flight/pending cleanup.
- Performance: scheduled backups stream in 64 KiB chunks / 8 MiB chunks from IndexedDB; benchmarks from Phase 1 remain applicable.

## Scope confirmation
No commit, tag, push, GitHub Release, installation, production folder/customer data changes.
