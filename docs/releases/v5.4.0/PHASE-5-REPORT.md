# Phase 5 Report - Expiry, permanent retention, export/delete and audit (v5.4.0)

Date: 2026-12-26
Scope: P5 only (5-year policy, EXPIRED/PERMANENT/MISSING/CORRUPT, warnings, export, explicit delete, audit); no commit/tag/release/install.

## Delivered
- Server (`ArchiveService.cs`):
  - expiry/permanent status computation (`expiresAt` local Jan 1 Y+years+1; `permanentRetention` -> permanent; never auto-deleted); `/api/archive/expiry-report?verify=1` checks file presence + full verify for corrupt detection, updates index statuses, returns expired/permanent/missing/corrupt lists;
  - `/api/archive/export` streams original file bytes with attachment headers, same SHA-256 copy, original retained, audit `archive-exported`;
  - `/api/archive/delete` requires explicit `confirmed:true`; permanent retention additionally requires `permanentConfirmed:true`; audits `expired-delete-requested`, `expired-delete-failed` (file kept) or `expired-delete-confirmed`; refuses missing files without silent success; removes index entry on success;
  - `/api/archive/verify` and `/api/archive/list`/status reflect missing/corrupt/permanent/expired status; `/api/archive/status` includes `expiryCounts`; retention settings (`years`, `permanent`) via `/api/archive/settings`.
- `storage/expiry.js`: report/verify, export download, explicit delete with confirmed/permanent confirmation, retention setting update, local index fallback.
- UI:
  - ARHIVA: warnings for EXPIRED/MISSING/CORRUPT, status/expiry dates per item, “Izvezi kopiju”, explicit “Obriši isteklо/potvrda” and permanent double-confirm, retention years/permanent controls loaded from launcher settings and persisted;
  - dashboard banner: expired/missing/corrupt warnings in addition to history thresholds, refreshed via expiry report;
  - Settings summary (`#bkInfo`): EXPIRED/MISSING/CORRUPT warning counts;
  - launcher card (`LauncherApp.cs`): EXPIRED/MISSING/CORRUPT warning notice from status expiry counts.

## Tests executed
Command: `node --test --test-concurrency=1 tests/phase5/p5-expiry.test.mjs`
Result: **2/2 PASS**:
- calculation/statuses (annual backup Y2020 expired, Y2021 active, manual permanent, annual archive Y2020 expired), no auto-deletion, export copy byte/SHA equality + original retained + audit, delete without confirm rejected, permanent needs separate confirmation, successful explicit delete removes file+index+audit, missing file failure audited/no false success, corrupt detection without deletion, retention years=7 expiry formula + permanent setting no expiry/status permanent;
- UI: dashboard banner + Settings show EXPIRED warning, ARHIVA warnings/list/export+delete buttons, retention UI persists to API, clicking delete with confirmation removes expired file from disk and index.

## Risks / notes
- Expired files are intentionally retained forever until explicit user action; disk-space grow is by design and shown in warnings/export/delete UI.
- UI deletion uses explicit confirmations; permanent delete additionally requires the second confirmation.

## Scope confirmation
No commit, tag, push, GitHub Release, installation, production folder/customer data changes.
