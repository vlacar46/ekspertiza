# Phase 3 Report - Annual archive, rollover, ARHIVA UI, history (v5.4.0)

Date: 2026-12-26
Scope: P3 only (annual archive rollover, plan/preview/confirm, auto later rollovers, immutable parts, ARHIVA/dashboard UI, D-11 history); no commit/tag/release/install.

## Delivered
- `storage/annual.js`:
  - deterministic `orderYear` (strict `dd.mm.yyyy.` prijem, `-YY` pivot 70, local vreme fallback, ambiguous/current/open handling), done rules consistent with `buildOrders` (finished docs/conflict resolution/closed);
  - async plan/preview per year with canonical SHA-256 `planHash` covering order/history/closed/prez/photo digests + counts, leftActive (open, olderOpen, ambiguous, restored), raw size estimate;
  - streaming annual-archive upload: `payload/format.json`, order shards (max 250 orders / 8 MiB target, Unicode preserved), external photo entries/parts when bundle exceeds target, summary `orders` (minimum PII, no comments/contacts), `orderShards`, `counts`, server `.ekpz` validation;
  - two-phase apply: `arhiva_journal_v1` planned -> archive_committed with receipt -> single IndexedDB readwrite transaction verifying digests/planHash, deleting archived orders/history/closed/prez/photos, adding archive record/restoredKeys, journal completed; cache reload, audit/launcher notifications, cleanup; plan mismatch leaves data untouched;
  - first rollover preview+confirm, decline persistence (`lastPreviewedYear`/declinedYear + `rollover-declined` audit, no changes), automatic later rollovers without blocking modal with toast/audit and retry, journal recovery (`arhiva_journal_v1` + launcher `/api/archive/rollover-status`), explicit `archiveYear({includeRestored})` re-archive into next immutable part.
- `launcher/ArchiveService.cs` additive:
  - launcher operation journal `archive-op-journal.json` (writing/verifying/committed, startup cleanup + `operation-abandoned` audit, rollover status/complete/declined endpoints);
  - server index archive entries store `orderKeys`, planHash; full annual-archive semantic validation/enrichment; rollover state in `backup-state.json`.
- UI:
  - `ui/archives.js`: ARHIVA dialog (archive list by year/part/size/status/counts, restored keys list, warnings, year plan preview with candidates/left-active/ambiguous/restored/destination, confirm/decline, progress/cancel, merge/restore buttons);
  - `index.html`: ARHIVA button in dashboard header, dashboard year filter `#dYear`, “Vraćeni iz arhive” filter `#dReturned`, archive dialog, restore input accepts `.json,.ekpz`;
  - `ui/dashboard.js`: orderYear/fromArchive annotation, year + returned filters, archive tag on rows, dashboard render hook;
  - `ui/backup-agent.js`: init recovery/rollover only when v5.4 launcher active;
  - `orders/order-store.js`: removed `HIST_MAX` silent trim (`l.slice(-HIST_MAX)`), history saved in full; warnings at 45,000/50,000 in dashboard banner/ARHIVA.

## Tests executed
Command: `node --test --test-concurrency=1 tests/phase5/p3-rollover.test.mjs`
Result: **2/2 PASS** (multi-scenario):
- first rollover preview (2025+2024, ambiguous/restored shown), decline leaves data/archive untouched + audit, explicit ARHIVA 2025 confirm creates `Archives/2025/Ekspertiza-archive-2025.ekpz`, manifest/counts/expiry/index/verify, IDB deletions only for archived keys, audit/rollover-completed/state; remaining 2024 auto rollover; late 2025 order creates immutable `-p02` (part1 bytes unchanged); restored key auto-skip and explicit `archiveYear(includeRestored)` creates `-p03`;
- planHash race abort with no changes/journal; dashboard year filter + returned-from-archive filter; 50,001 history records -> warning banner and `Hist.save` keeps all 50,002 records (no slice).

## Risks / notes
- Plan digest includes full record digests; very large photo sets increase planning CPU time proportionally; entries are bounded.
- Annual archive reconstruction/merge is covered in P4; archive files remain launcher-validated before any deletion.

## Scope confirmation
No commit, tag, push, GitHub Release, installation, production folder/customer data changes.
