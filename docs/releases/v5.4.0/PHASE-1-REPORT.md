# Phase 1 Report - `.ekpz` format, manifest, streaming core (v5.4.0)

Date: 2026-12-26
Scope: P1 only (container/manifest/streaming primitives); no commit/tag/push/release/install.

## Delivered
- `launcher/ArchiveService.cs` new `.ekpz` core:
  - custom streaming ZIP writer (`ZipStreamWriter`, UTF-8 names, data descriptors, ZIP64 central directory/locator support, STORE + Deflate `CompressionLevel.Optimal`, auto store fallback for small entries where Deflate expands);
  - raw ZIP central-directory inspector (`ZipRawInspector`) enforcing allowlist paths, methods 0/8, UTF-8 flag, no encryption/unsupported GPBF bits, duplicate/name/path checks, ratio/size/count limits, directory/symlink attributes, ZIP64 EOCD/locator;
  - streaming entry API `/api/archive/begin|entry|meta|finish|cancel|list|manifest|verify|operation|getentry` with token/Host/Origin checks, preflight free-space reserve, single-flight, bounded 64 KiB streaming, cancellation cleanup, atomic temp->final move, SHA-256 manifest/entries/integrity;
  - strict JSON validation (depth 256, number length 255, duplicate keys rejected, strict UTF-8, no BOM) and semantic validation for `full-backup` (kv/photos/counts) and `annual-archive` (shards/orders/photo entries/counts/PII-minimal summary).
- `storage/archives.js`: bounded IndexedDB streaming chunk builders (`streamKvChunks`, `streamPhotoChunks`, KV array/object/entry chunks, photo-batch/photo-part).
- `js/storage.js`: streaming readers (`kvKeys`, `readKvValue`, `readPhotoRecord`, `streamKvRecords`, `streamPhotoRecords`).
- `launcher/Models.cs`, `Program.cs`, `BackupService.cs`, `LauncherApp.cs`, `build.ps1`: `ArchiveV54` config flag / `--archive-v54` / `--archive-dir`, attached service, composite HTTP handler.
- `index.html`, `sw.js`: include `storage/archives.js`.

## Tests executed
Command: `node --test --test-concurrency=1 tests/phase5/p1-ekpz.test.mjs`
Result: **5/5 PASS**:
- minimal/normal `.ekpz` roundtrip, manifest schema 1, sorted entries, SHA/verify/list/manifest/missing format rejection;
- annual-archive scope with UTF-8 content, retention expiry (local Jan 1), large (>4 MiB raw) archive streaming verify, deterministic archive bytes;
- limits/security: path traversal/absolute/non-allowlist paths, reserved manifest, auth/Host/Origin, cancel cleanup, malformed/truncated, encryption, duplicate ZIP names, traversal ZIP, zip bomb ratio, oversized entry, SHA tamper, manifest tamper, missing entry, strict duplicate JSON, missing UTF-8 flag, ZIP64 EOCD/locator;
- disk-full preflight (507), oversized Content-Length rejected before body;
- JS streaming iterators (KV chunk split/reconstruct/order/Unicode, photo batching/parts, IndexedDB streaming).

Additional verification: `node tests/fixtures/generate-fixtures.mjs --check` PASS (4/4), `node tests/golden/capture.mjs --verify` PASS (16/16).

## Risks / notes
- Semantics validation reconstructs per-entry JSON in memory for verification; entries are bounded by 256 MiB and streamed by hash/size; full bounded-memory reconstruction on restore is done entry-by-entry (P4).
- Launcher binary rebuilt in `launcher/bin/EkspertizaLauncher.exe` for tests; not staged/published.

## Scope confirmation
No commit, tag, push, GitHub Release, installation, production folder/customer data changes.
