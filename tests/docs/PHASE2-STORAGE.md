# Phase 2 — storage, data integrity and backup hardening

Scope: existing data layer only; no UI redesign, no business-rule/document-output changes, no IndexedDB schema/version change,
no renames of stores/fields and no backup format change. Phase 3 was not started.

## Audit findings (before changes)

- `js/storage.js` (`EkspertizaDB`) used `ekspertiza-v5` version 1 with stores `podaci` (kv, keyPath `key`),
  `fotografije` (keyPath `key`) and `rezervne_kopije` (keyPath `id`). No indexes.
- History (`istorija_ekspertiza` array, max 50,000), orders (`nalozi` map), closed/pickup maps and settings are single
  kv values. A change rewrote the whole value; there is no per-record schema to change without breaking backup format.
- `setLocal` returned `true` and updated cache before the IndexedDB transaction; failures were only `console.error`-ed.
  There was no way to await persistence, and UI toasts reported success before commit.
- Order/document writes used several independent `LS.set` calls (e.g. history + `nalozi` + numbering), not atomic.
  `restoreSnapshot` did not wait for queued writes; a stale queued write could race restore. `saveImportedBackup` restored
  data and then wrote the import backup record in a separate transaction.
- `restoreSnapshot` had only shape checks (format/arrays) and silently ignored bad entries; the UI had no pre-restore
  validation, so a malformed backup could clear data before failing.
- Read paths cloned huge values unnecessarily:
  - `buildOrders` called `Nal.ensure()` → deep clone of all orders; `PREZ.get` deep-cloned the whole pickup map **per order**.
  - `Nal.get` cloned the entire orders map per lookup; history dialog called it once per group.
  - Customer autocomplete did `Object.values(Nal.all())` (full orders clone) on every keystroke.
  - `historyMatch` joined and uppercased 9 fields for every snapshot on every history render/search.
- `EkspertizaDB.init()` deep-cloned every kv value loaded from IndexedDB (a second full copy of history/orders on startup).
- `stats()` loaded all kv values, all photo records and **all backup snapshots** just to count them; `listBackups()` loaded
  all backup snapshots (up to 12 × full database) for metadata, and auto-backup retention re-read the whole backup store.
- `makeSnapshot` read kv and photos in two separate readonly transactions (not a consistent point-in-time view).
- `getPhotos`, `all` and some read helpers did not handle transaction abort/error events symmetrically.
- Backup retention IDs could collide when two backups were created in the same millisecond (`auto-<Date.now()>` overwrite).
- Legacy photo migration loaded existing photo values only to build a set of keys (only keys were needed).
- Storage quota/persist handling: `navigator.storage.persist()` was fire-and-forget; quota failures surfaced only as
  unhandled promise rejections/logged errors.

## Changes (all backward-compatible)

### `js/storage.js` (`EkspertizaDB`)

- **Single serialized mutation queue** for kv writes, photo writes/deletes and restore/import; reads remain independent.
- **Atomic multi-key writes**: `setLocals(entries, {owned})` writes all keys in one `readwrite` transaction, updates cache
  optimistically (so legacy sync reads remain valid) and rolls cache back if the transaction fails/aborts. `setLocal` and
  internal `setLocalOwned` use the same path. Failure tracking: `flush()` waits for the queue and rejects with
  `StorageWriteError` (message/label list); `lastWriteFailure()` returns the last unhandled failure.
- **Consistent snapshot**: `exportSnapshot` flushes pending writes and reads kv+photos in one readonly transaction.
- **Backup metadata cache**: in-memory + `localStorage['ekp_backup_meta_v1']` hint (non-legacy key, ignored by migration),
  validated against `backups.count()`; falls back to a full scan on mismatch. `listBackups()` returns metadata without
  loading snapshot payloads when the cache is valid. Auto-backup retention and `saveImportedBackup` update/delete metadata
  atomically with their IndexedDB transactions.
- **Atomic auto-backup**: one transaction writes the backup record, trims retention to 12 and updates `v5_last_auto_backup`.
  New backup IDs avoid same-millisecond collisions (`auto-<ms>-N` only when needed; normal IDs unchanged).
- **Validated restore**: `validateSnapshot(s)` reports `{ok, errors, warnings, kvEntries, validKv, invalidKv, photoRecords, ...}`
  without touching data; `restoreSnapshot` keeps exact legacy shape error (`Backup nije validan ili nije podržan.`),
  still ignores invalid entries as before, awaits prior queued writes, runs clear+put in one transaction, aborts on error and
  rebuilds cache only after commit (re-applying any optimistic writes queued after restore). `saveImportedBackup` stores the
  import backup record in the **same transaction** as the restored kv/photos.
- **Efficient stats/keys**: `stats()` uses `count()` for kv/backups and reads only photo records; `migrateLegacyPhotos`
  uses `getAllKeys()` for existing photos.
- **Robust read transactions** with complete/error/abort handling in `all`, `getPhotos`, `getBackup`, `makeSnapshot`, `stats`.
- **Init** owns fresh IDB values without a redundant deep clone; schema validation on open gives a clear error if a store
  is missing (no version bump; fresh DB still creates version 1 schema).
- `storageStatus()` returns `{estimate, persisted}` safely when Storage APIs are missing/refused.

### Adapters and repositories

- `storage/local-store.js`: `LS.setOwned/setMany/setManyOwned`; `PREZ.peek` single-record raw lookup; `PREZ.get` clones one
  record instead of the entire pickup map.
- `storage/signatures.js`: `Sig.peek/get` single-signature lookup (no full signature-map clone for reads).
- `orders/order-numbering.js`: `rememberBrUpdates` (pure update list), `nextBr` uses `Hist.peek()`/`Nal.peekAll()`.
- `orders/order-store.js`:
  - `Hist.save` builds shallow copy-on-write history array (no deep clone of all snapshots), clones only changed snapshots,
    and commits history + numbering + order map as one atomic `LS.setManyOwned` transaction; `lastSavePromise` exposed.
  - `Nal.peekAll/peek/get` (get clones one record), `ensureView()` fast path (no clone/sort/write when no missing order),
    `putUpdates/put` single transaction including numbering, `rename/remove` single kv transaction; photo rename/delete only
    after kv commit (copy new before delete old; failures leave old/new copies, never delete photos on failed kv write).
- `ui/dashboard.js`: `buildOrders` uses raw read-only `Nal.ensureView()`, `EkspertizaDB.peekLocal('nalozi_zatvoreni')` and
  `PREZ.peek`; `saveNalog` is async: sync form validation and optimistic state, pending toast `Nalog <br> se čuva…`, awaits
  `Nal.put/rename` + `flush()`, then success toast; on failure rolls back cache and shows `Nalog <br> nije sačuvan: ...`,
  returning to form and closing chooser. Delete shows pending toast and awaits kv commit before success toast.
- `ui/autocomplete.js`: customer suggestions use raw `Nal.peekAll()` (read-only).
- `history/history-logic.js`: `historyMatch` checks each string field directly (no join/uppercase of all fields per row).
- `storage/backups.js`: restore dialog calls `validateSnapshot` **before** confirmation and only writes after save; success
  toast after `saveImportedBackup` resolves; restore errors show `Backup nije vraćen: ...`; manual backup awaits atomic create.
- `settings/settings-transfer.js`: import builds all updates (including merged history and `setup_done`) and commits them
  atomically, awaiting the transaction before applying UI/toast; failure shows `Uvoz nije uspeo: ...`.

### Schema / migration decision

- IndexedDB database name/version (`ekspertiza-v5`, v1), stores, key paths, kv keys and backup JSON format
  (`ekspertiza-backup`, version 5) are **unchanged**. No destructive migration, no schema version bump.
- Existing legacy migrations (`localStorage` keys and `ekspertiza-local-v1` photos) remain one-time/idempotent and were
  extended with tests for fresh initialization and failed migration recovery.

## Measured results (6,000-order deterministic fixture)

Full method and environment are in `tests/docs/phase2-baseline-6000.md`/`.json` and `phase2-after-6000.md`/`.json`
(same machine, headless Edge, n=3 warm samples, median; cold startup n=1; measured with `performance.now()` inside the
app iframe; not estimates). Baseline was captured immediately before Phase 2 changes on the
same `tests/fixtures/data/dataset-6000.json` (6,000 orders / 7,048 documents, 10.65 MB).

| Operation | Unit | Baseline (Phase 1) | After Phase 2 | Change |
| --- | --- | ---: | ---: | --- |
| Cold startup: first dashboard | ms (n=1) | 2038.9 | 388.2 | −81% |
| Cold startup: app ready | ms (n=1) | 2787.4 | 974.7 | −65% |
| Warm startup: first dashboard | ms median | 1519.1 | 423.5 | −72% |
| Warm startup: app ready | ms median | 1945.5 | 487.2 | −75% |
| Dashboard render (`dashboard-render.renderMs`) | ms median | 906.4 | 70.7 | −92% |
| History open (`history-all.clickHandlerMs`) | ms median | 1964.1 | 96.8 | −95% |
| History customer search (`history-customer-search.inputHandlerMs`) | ms median | 1847.5 | 18.4 | −99% |
| Customer autocomplete handler | ms median | 57.2 | 9.3 | −84% |
| Save order handler (`handlerMs`, incl. dashboard re-render) | ms median | 917.6 | 152.8 | −83% |
| Save order to observed IDB persist (`persistMs`) | ms median | 992.8 | 248.2 | −75% |
| Backup create (`autoBackup(true)`) | ms median | 327.7 | 195.3 | −40% |
| Backup restore (`restoreSnapshot`) | ms median | 196.8 | 194.6 | ~0% (10 MB transaction dominated) |
| Statistics render handler | ms median | 64.9 | 66.1 | ~0% (noise) |
| JS heap after load (`performance.memory` used) | MB | 29.55 | 26.62 | −10% |

`history-customer-search.toFrameMs` improved 1907.1 → 48.3 ms; `dashboard-render.toFrameMs` 906.6 → 78.2 ms.
The after benchmark in `phase2-after-6000.json` includes the final code (`init` clone removal, unique backup IDs).
`tests/phase2/large-dataset.test.mjs` repeats a separate direct-run assertion at 6,000 orders (dashboard ~100 ms,
history ~35 ms, search ~28 ms, autocomplete ~15 ms, backup create ~588 ms under test load, restore ~520 ms) — timings
vary with machine load; the table above is the benchmark runner result.

## Tests

- Existing characterization `01`–`06` (30 tests): all pass unchanged.
- New `tests/phase2/storage-integrity.test.mjs` (5 tests): golden backup restore compatibility; atomic multi-key writes +
  concurrent queue / restore precedence; simulated quota error rollback + UI save failure + recovery; photo/signature
  export/restore + malformed restore rejection before confirm; storageStatus + backup metadata consistency.
- New `tests/phase2/migrations.test.mjs` (3 tests): fresh install schema/onboarding; failed legacy photo migration recovery;
  minimal/partial backup restore and restart with defaults.
- New `tests/phase2/large-dataset.test.mjs` (1 test): 6,000 orders correctness + generous performance guardrails.
- Golden outputs: `node tests/golden/capture.mjs --verify` → 16/16 match.
- Fixtures: `node tests/fixtures/generate-fixtures.mjs --check` → deterministic (small/1000/10000 hashes unchanged; new
  `dataset-6000.json`).

## Remaining technical debt / risks

- Whole-history array, whole-orders map and whole closed/pickup maps remain single kv values (required to preserve backup
  format and all Phase 0/1 behavior). Each document/order change still rewrites its full collection; write/restore cost
  grows linearly with archive size. Normalized per-record stores/indexes would be a future schema change requiring a
  versioned migration, not done in Phase 2.
- Person photo data is stored per order key (`nalog:<broj>`) with full base64 data URLs; large photo sets still cost
  storage/quota and backup size. No automatic deletion/compression policy was added.
- Backup metadata cache is local to the origin (memory + localStorage hint validated by store count). Concurrent tabs or
  external IndexedDB tools that replace backups with the same count could make the hint stale until reload; normal app
  operations update it atomically. First list after cache loss still scans backup payloads once (no store index/schema v2).
- `Nal.rename`/`remove` photo operations are intentionally separate from the kv transaction (new photos copied before old
  deleted; failed kv leaves photos untouched; failed photo cleanup can leave orphan records but never loses photos).
- Multi-tab concurrent editing is not coordinated beyond IndexedDB `versionchange` connection close (same as before).
- Quota errors are now surfaced/rolled back, but no UI capacity meter or proactive cleanup workflow was added (manual
  backup/export remains the recovery path).
- Phase 3 has not been started.
