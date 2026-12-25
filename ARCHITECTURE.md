# Ekspertiza — Phase 1 modular architecture

Production remains classic browser scripts loaded by `index.html` (no build step, no dependencies, offline SW cache updated in `sw.js`).
Modules expose their public API on `window.Ekspertiza` (`EK`) for reuse/testing, while legacy global names are kept for existing
inline handlers, characterization tests and the Phase 0 benchmark probes. No IndexedDB schema or storage format changed.

## Module map

- `core/utils.js` — pure helpers: `num`, `esc`, `deb`, `fmt`, `clone`, `rvGet/rvSet`.
- `core/dates.js` — pure date/number formatting and parsing: `fd`, `pd`, `fdens`, `yy`, `fbr`, `today`, `monthsBetween`, `dfmt`, `dnum`.
- `orders/order-rules.js` — order/document model: `DOCS`, `FINISH_DOCS`, `DOC_CHIPS`, `NAL_IDS`, `verdict`, `docDone`, `blockedBy`, `conflicting`, `confirmConflict`, `stripVerdict`, `requiredDocumentFields`.
- `orders/order-numbering.js` — pure `nextOrderNumber` + storage adapter `nextBr`/`rememberBr`.
- `orders/order-store.js` — `Hist`, `Nal` repositories (`HIST_MAX`, `BASE`, `NAL_EDIT`); snapshot/apply remain UI adapters.
- `customers/customer-suggestions.js` — pure model/place/seller/customer suggestion builders.
- `customers/sellers.js` — seller list (`PV`) base + user additions/removals.
- `batteries/battery-model.js` — `exideDatum`, `findBattery`, `batteryTypeFor`, `warrantyValueFor`, `GARANCIJE`.
- `testing/calculations.js` — pure `peukertC20`, `massLossPct`, `spreadHitValue`.
- `testing/analyzer.js` — pure `analyzeBattery(facts, thresholds, params)`; UI `analyze()` builds the facts DTO from the form.
- `history/history-logic.js` — pure `historyMatch`, `groupHistorySnapshots`.
- `statistics/statistics.js` — pure `ishod`, `normSer`, `serijaMesec`, `statPonavljanja`.
- `documents/texts.js` — immutable `DOCUMENT_TEXTS_BASE`, mutable `DOCUMENT_TEXTS_ACTIVE`, `T()`, `P()`.
- `documents/mail-template.js` — pure customer notification HTML builder (`buildMailHtml`).
- `documents/excel.js` — Excel/CSV row builder and export.
- `documents/batch-export.js` — batch PDF ZIP/folder export (`ZipW`, `PA`).
- `documents/word-export.js` — Word export coordination (`renderWordDocument`).
- `documents/exporter.js` — `validate`, `exportDoc`, `fname`, generator collect adapters and export dispatch.
- `pdf/pdf-export.js` — PDF-specific `fitK` + `renderPdfDocument` (print engine stays in `js/generator_pdf.js`).
- `storage/local-store.js` — `LS` adapter over `EkspertizaDB` and pickup records `PREZ`.
- `storage/signatures.js` — `Sig` signature repository.
- `storage/backups.js` — backup info/create/download/restore UI operations over `EkspertizaDB`.
- `settings/settings-model.js` — settings defaults, limits, configurable text fields, `applyLimits`, `applyTexts`, `readLimits`.
- `settings/theme-model.js` — pure theme/accent color computations.
- `settings/logo.js` — logo load/preview/PDF logo helpers.
- `settings/settings-transfer.js` — legacy settings JSON export/import.
- `ui/dom.js` — `$`, `Q`, `toast`, `hideSplash`.
- `ui/theme.js` — theme/accent/look/fx DOM application (reverted on settings cancel).
- `ui/settings.js` — settings form rendering, servicemen/signatures UI, first-run wizard.
- `ui/downloads.js` — `saveBlob`, `download`, `stamp`.
- `ui/photos.js` — document photos memory/IndexedDB operations.
- `ui/form.js` — form fields, calculations, checks, templates, auto-text, draft save, `newDoc`/`refresh`.
- `ui/autocomplete.js` — `ac` widget, `applyBatteryModel`, `setupSearch` using pure suggestion builders.
- `ui/dashboard.js` — dashboard/order screens, chooser, order form actions, `initDash`.
- `ui/history.js` — history dialog rendering/actions.
- `ui/statistics.js` — statistics dialog rendering.
- `js/app.js` — bootstrap only: global keyboard shortcuts, `init()` order and startup wiring.
- Existing stable document/storage engines remain in `js/`: `generator_docx.js`, `generator_pdf.js`, `pdf_vector.js`, `opravdana.js`, `revers.js`, `storage.js` (only text-source references switched to `DOCUMENT_TEXTS_ACTIVE`).

## Load order

Head (before existing doc generators): data scripts → `core/` → `documents/texts.js` → domain pure modules (`batteries`, `testing`, `orders/order-rules`, `orders/order-numbering`, `history`, `statistics`, `customers/customer-suggestions`) → `settings/settings-model.js`, `settings/theme-model.js`, `documents/mail-template.js` → existing logo/generators/storage.
Bottom (after DOM): `ui/dom.js` → storage adapters → `orders/order-store.js` → `customers/sellers.js` → UI modules → document/PDF exporters → backup/settings transfer → `js/app.js` (`init()`).

## Phase 1 fixes

- Base document texts are immutable: `DOKUMENT_TEKSTOVI` and `DOCUMENT_TEXTS_BASE` are never mutated; runtime settings/limits apply only to `DOCUMENT_TEXTS_ACTIVE`, which all generators read.
- Cancelling the settings dialog now reverts live preview state: saved theme/accent, look and fx are re-applied on `#dSet` close (including their `localStorage` hints), so cancelled edits do not leak into the active application.
- No storage schema, backup format, document layout/content or business rules were changed; verified by the existing 28 characterization tests, 16 golden outputs and additional Phase 1 regression checks.

## Phase 2 storage hardening (backward-compatible)

- `js/storage.js` keeps `ekspertiza-v5` version 1, stores `podaci`/`fotografije`/`rezervne_kopije`, key paths, backup JSON format (`ekspertiza-backup`, version 5) and legacy migration behavior.
- All mutating storage operations go through one serialized operation queue. `setLocals` writes multiple kv keys in one IndexedDB transaction with optimistic cache updates and rollback on failure; legacy sync `LS.set`/`setOwned` callers still get immediate cache reads.
- Writes are tracked (`EkspertizaDB.flush()` waits and rejects with `StorageWriteError` on failures; `lastWriteFailure()` exposes the last error). `Hist.save`, `Nal.put`, `Nal.rename`, `Nal.remove` build their kv changes as one atomic transaction (history + orders + numbering + closed/pickup maps). `saveNalog` shows a pending message and only reports success after the transaction/flush succeeds; failure rolls back cache and restores the form.
- `restoreSnapshot` validates shape, runs clear+put in one transaction, rebuilds cache only after commit, and `saveImportedBackup` atomically stores the import backup record with the restored data. `validateSnapshot` provides detailed pre-restore validation used by the backup dialog; malformed files are rejected before confirmation.
- `exportSnapshot` reads kv and photos in one readonly transaction; `stats()` uses store counts and reads only photo records (no longer loads full history/orders/backup snapshots); backup metadata is cached in memory + a validated non-legacy localStorage hint (`ekp_backup_meta_v1`) and auto-backup retention/import run as atomic transactions.
- Read paths avoid full deep clones: `Hist.peek()`/`Nal.peekAll()`/`Nal.peek()`/`PREZ.peek()` are used by dashboard/history/autocomplete read-only code; `Nal.get` clones one order only; `Nal.ensureView` has a no-missing-order fast path; `historyMatch` checks fields directly; init no longer clones IDB rows on load. `stats`, `autoBackup` retention and `exportSnapshot` remain storage-format compatible.
- Legacy photo migration copies only missing keys using `getAllKeys()` and remains idempotent; failures are caught leaving old data untouched.
## Phase 3 launcher, updater and shortcuts

- `launcher/` contains the C# WinForms launcher (`EkspertizaLauncher.exe`, rebuild with `launcher/build.ps1`), minimal loopback HTTP server, signed-update client/installer, and Node release-signing tooling (`release.mjs`, `release-lib.mjs`, `keygen.mjs`). WebView2 SDK binaries are vendored in `launcher/lib/webview2/` and copied beside the exe by `build.ps1`; the application opens in an embedded Edge WebView2 window (`WebView2Form.cs`) with its persistent User Data Folder under `stateDir\WebView2` (outside `appRoot`). GUI startup checks/stages/installs an available signed update before starting the server/WebView2 app; offline or failed updates retain and open the previous valid version. External browser fallback remains available if WebView2 Runtime is missing or `--external-browser` is used.
- Existing browser IndexedDB data is not shared automatically with WebView2: `ui/migration.html`/`ui/migration.js` plus loopback `/api/migration/*` provide a read-only source snapshot upload (including `podaci`, `fotografije` and `rezervne_kopije`), SHA-256 whole-data digest/count verification and atomic import into an empty WebView2 profile; original browser data is never changed or deleted.
- `version.json` is the single authoritative application version (5.3.0, releaseId `2026.12.25-backup1`).
- `ui/shortcuts.js` adds non-conflicting keyboard shortcuts and Esc dialog handling (reference: `tests/docs/KEYBOARD-SHORTCUTS.md`); tooltips updated; existing `js/app.js` shortcuts remain.
- `sw.js` cache bumped to `ekspertiza-v61-20261224-webview2`; migration/API routes are never cached and cross-origin requests are passed through; `ui/shortcuts.js` and `version.json` stay offline-cached.
- Storage origin `http://127.0.0.1:8080/` and IndexedDB `ekspertiza-v5` are unchanged; launcher signs/verifies manifests (RSA PKCS#1 v1.5 SHA-256), validates ZIP paths, stages/backs up/swaps app files only (never browser data), and recovers/rolls back failed or interrupted updates. Launcher never opens a browser automatically on startup/update/rollback (only explicit "Otvori aplikaciju" button; legacy `AutoOpenBrowser=true` ignored) and creates `Ekspertiza.lnk` on the actual Windows Desktop known folder only when missing via a unique temp `.lnk` + non-overwriting move, leaving existing shortcuts untouched; icon resolution prefers `<exeDir>\app\icon.ico` then development project-root `icon.ico`, warnings are logged if both are missing, creation failures do not block startup, and temp files are cleaned in `finally`. `MaxPackageBytes` is validated against the signed manifest before download and enforced on streamed bytes. `x.bat` remains unchanged.
- Measured 6,000-order 6000 fixture before/after results are in `tests/docs/phase2-baseline-6000.md`/`.json`, `phase2-after-6000.md`/`.json`; summary in `tests/docs/PHASE2-STORAGE.md`.

## Launcher backup, security and UX (v5.3.0 / releaseId 2026.12.25-backup1)

- `launcher/BackupService.cs` adds the opt-in automatic daily local backup using the existing `EkspertizaDB.exportSnapshot()` v5 format, manual backup, settings (folder/keep/includePhotos/autoRotate), auto-only rotation, safe `.part` upload/finalization, and truthful status in `launcher/LauncherUi.cs`/`LauncherApp.cs`.
- `ui/backup-agent.js` runs only when the launcher provides `#backup=<token>`, sends a 2 s heartbeat and a `pagehide` unavailable signal; `BackupService` defers requests when the app session is closed/stale and reopens on `/ready`/`/heartbeat`/`/next`.
- `launcher/LauncherCore.cs` adds central `LogSanitizer` redaction for logger output/URLs/exception text; active session tokens are registered and never written to `launcher.log` or `backup-state.json`. Existing pre-hotfix logs are not deleted automatically.
- `ui/ux.js`, `ux.css` and the updated UI modules add keyboard navigation/accessibility/status fixes while keeping the existing storage/origin/backup format v5 and Camera protocol unchanged.
- `sw.js` cache bumped to `ekspertiza-v65-20261225-v5.3.0-backup`; the full regression suite is 100/100 tests plus golden 16/16 and fixture determinism.

## Camera integration (v5.2.0 / releaseId 2026.12.25-camera1)

- `launcher/CameraIntegrationService.cs` adds loopback-only `/api/camera/*` routes behind host/origin checks and a per-launch `X-Camera-Token` (kept in memory by the page, delivered in the URL fragment and removed from the URL at startup). It is a client of the Bridge loopback Adapter API (`http://127.0.0.1:8444`, DPAPI `adapter.token`) and never opens IndexedDB itself.
- `ui/camera.js` runs only when `#camera=<token>` is present. It derives the active target from the live form state (only an open saved document, or a saved `NALOG` edit with `f_id_br === NAL_EDIT`; never an unsaved new order), publishes target acquire/heartbeat/release, syncs the saved-order catalog, consumes pending deliveries, downloads original bytes through the launcher, verifies SHA-256 and JPEG dimensions, and appends via `EkspertizaDB.appendCameraPhoto` before sending ACK.
- `js/storage.js` keeps `ekspertiza-v5` v1, the three stores and keyPaths unchanged. New `appendCameraPhoto(key, photo, guard, meta)` and `updatePhotos(key, mutator)` run in the existing single serialized mutation queue. `guard()` executes synchronously after `open()` and immediately before the readwrite transaction; duplicate detection uses `sourceId` or `sha256`. New photo fields (`sha256`, `sourceId`, `source`, `addedAt`) are optional/backward-compatible with `{d,w,h}`.
- `ui/photos.js` routes manual add/remove/persist through the same serialized `updatePhotos` read-modify-write path so camera appends and manual edits cannot overwrite each other; camera results refresh `PHOTOS`/`thumbs` only when the affected order is still open.
- Delivery status only becomes `assigned` on the phone after IndexedDB commit + `flush()` + ACK; on target change/rename/delete/guard denial the page NACKs (`target_changed`/`order_missing`), on storage/write failure it NACKs `storage_error` (retryable) and the retry finds `alreadyPresent=true`. A lost ACK or duplicate upload produces one IndexedDB photo.
- Restore (`storage/backups.js`) suspends camera processing and closes the target before replacing IndexedDB; `pagehide` releases the target; the launcher preserves `#camera` across one-time migration redirects.
- `sw.js` cache bumped to `ekspertiza-v62-20261225-camera`; `/api/*` remains network-only and is never cached. The Camera integration adds no cloud, accounts or external services.
- Tests: `tests/phase4/camera-page.test.mjs`, `tests/phase4/launcher-bridge-e2e.test.mjs`, `tests/phase4/webview2-camera.test.mjs` (run launcher/WebView2 tests sequentially because the launcher mutex is single-instance).
- Source snapshot for the released Camera components lives under `camera/`: Bridge 1.1.0 (`camera/bridge/`), Android 1.0.0 (`camera/android/`), packaging scripts/installers (`camera/packaging/`), Bridge/real-device tests (`camera/tests/`), synthetic fixtures (`camera/testdata/`) and historical reports (`camera/docs/`). Build outputs, local configuration, keys, tokens, databases, APKs/ZIPs and real test evidence are excluded by `camera/.gitignore`.
