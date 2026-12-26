# Phase 4 Report - Restore & merge engine (v5.4.0)

Date: 2026-12-26
Scope: P4 only (legacy/`.ekpz` restore, single-order, annual MERGE, conflicts, safety backup, journal/recovery, D-04/D-22); no commit/tag/release/install.

## Delivered
- Launcher (`ArchiveService.cs`):
  - `/api/archive/restore/verify` (multi-file session with 15-minute restoreId, full deep verify), `/api/archive/restore/entry` (streamed decompressed entry bytes with session/file/path checks), `/api/archive/restore/event` (sanitized restore audit), `/api/archive/import-file` (external `.ekpz` upload streamed to temp, verified, registered in memory index, cleanup on failure);
  - existing manifest/verify/getentry endpoints fall back to imported items.
- `storage/restore.js`:
  - full `.ekpz` restore: stream entries via restore session, strict format/source check, kv chunk reconstruction (entry/array/object), photo-batch/part reconstruction (1:1 photos), counts checks; safety backup (`category:'safety'`, photos) before destructive apply; journal `arhiva_restore_journal_v1` validating/applying/completed; single IDB `podaci`+`fotografije` transaction; `photosIncluded:false` replaces `podaci` and leaves `fotografije` untouched (D-04); no `import-*` record (D-22); cache reload/notify/audit; cancellation; recovery from safety backup;
  - legacy v5 JSON restore via new engine (strict shape validation) with same safety/journal/D-04/D-22 behavior; invalid snapshot rejected before any change/safety; offline/legacy fallback retained only when v5.4 launcher endpoint is absent (preserves old tests);
  - annual archive reader (order shards + external photo entries/parts), MERGE across all parts and single-order restore; conflict detection reasons order/history/closed/prez/photos; default skip in MERGE, explicit `overwriteKeys` only; single-order conflict returns `needsConfirm` without changes unless explicitly overwritten; idempotent re-merge; `restoredKeys` updated in `arhiva_indeks_v1`; archive files never modified.
- `storage/backups.js`: file-picker restore dispatches `.ekpz` through import+restore engine; legacy JSON through new engine when v5.4 launcher available, old flow otherwise; confirms mention photos remaining for metadata-only.
- `ui/archives.js` + `index.html`: ARHIVA list merge buttons, merge preview with per-conflict explicit overwrite checkboxes (default unchecked), backup list restore buttons, progress events, `.ekpz` picker accepted.
- `ui/backup-agent.js`: restore journal recovery before rollover init when v5.4 launcher active.

## Tests executed
Command: `node --test --test-concurrency=1 tests/phase5/p4-restore.test.mjs`
Result: **4/4 PASS**:
- full manual `.ekpz` restore: safety `.ekpz` created/valid, kv/order/photos restored, journal cleared, audit restore-completed, no `import-*` backup record, external `.ekpz` import upload + restore;
- metadata-only `.ekpz` restore: `podaci` replaced, photographs untouched (D-04), safety backup includes photos;
- annual MERGE 3 parts? all orders: no-conflict merge restored records/maps/photos, restoredKeys + dashboard archive marks, idempotent second merge skips all with no duplicates, modified conflict default skip, explicit overwrite replaces only chosen key, single-order default conflict unchanged/explicit overwrite/non-conflict restore, archive SHA unchanged;
- legacy v5 JSON new engine: invalid rejected, restore + no `import-*`, D-04 no-photo restore preserves photos, cancel no changes/journal cleared, safety failure aborts before changes, journal recovery restores safety state + audit.

## Risks / notes
- `payload/ekpz` reconstruction currently keeps reconstructed full snapshot in memory during the atomic IDB apply (bounded by archive contents; entry streaming avoids whole ZIP buffering). Large-archive memory profiling was not part of P4 automated gate and is listed for P6/performance review.
- Merge conflict overwrites replace active records for the chosen key; untouched other keys remain.

## Scope confirmation
No commit, tag, push, GitHub Release, installation, production folder/customer data changes.
