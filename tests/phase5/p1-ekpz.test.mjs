import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import zlib from 'node:zlib';
import { BrowserSession } from '../support/browser.mjs';
import { openApp } from '../support/app.mjs';
import {
  makeArchiveEnv, startArchiveServer, stopArchiveServer, api, sha256, utf8,
  beginArchive, putEntry, putMeta, finishArchive, formatEntry, createMinimalFullBackup,
  rawZip, injectIndexItem, sleep, APORT,
} from './helpers/archive-test-helpers.mjs';

function serverLike() {
  const base = `http://127.0.0.1:${APORT}`;
  return { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) };
}

test('P1 archive: minimal/normal .ekpz roundtrip, manifest schema 1, verify, list, manifest read', { timeout: 120000 }, async (t) => {
  const env = await makeArchiveEnv(t);
  await startArchiveServer(t, env);
  const begin = await beginArchive(APORT, env.token, {
    scope: 'full-backup', kind: 'backup', category: 'manual', slot: '2026-12-26',
    photosIncluded: false, createdAt: '2026-12-26T12:00:00.000Z', appVersion: '5.4.0',
  });
  const opId = begin.operationId;
  assert.equal(begin.fileName, 'Ekspertiza-manual-2026-12-26.ekpz');
  const fmt = formatEntry('full-backup', { photosIncluded: false });
  let r = await putEntry(APORT, env.token, opId, 'payload/format.json', 'format', fmt);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.type, 'format');
  const kv1 = { kind: 'entry', key: 'aktivni_serviser', value: 'PETAR TESTIĆ' };
  r = await putEntry(APORT, env.token, opId, 'payload/kv/0001.json', 'kv-entry', kv1);
  assert.equal(r.status, 200, r.text);
  const kv2 = { kind: 'array-chunk', key: 'istorija_ekspertiza', items: [{ id: 1, doc: 'EKSPERTIZA', broj: '1-24', komentar: 'čćžšđ' }] };
  r = await putEntry(APORT, env.token, opId, 'payload/kv/0002.json', 'kv-array-chunk', kv2, 'store');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.type, 'kv-array-chunk');
  const kv3 = { kind: 'object-chunk', key: 'nalozi', items: [['12-25', { broj: '12-25' }]] };
  r = await putEntry(APORT, env.token, opId, 'payload/kv/0003.json', 'kv-object-chunk', kv3);
  assert.equal(r.status, 200, r.text);
  await putMeta(APORT, env.token, opId, 'counts', { orders: 1, historySnapshots: 1, kvEntries: 3, photoRecords: 0, photos: 0 });
  await putMeta(APORT, env.token, opId, 'kv', [
    { key: 'aktivni_serviser', mode: 'entry', chunks: [{ path: 'payload/kv/0001.json' }] },
    { key: 'istorija_ekspertiza', mode: 'array', chunks: [{ path: 'payload/kv/0002.json', items: 1 }] },
    { key: 'nalozi', mode: 'object', chunks: [{ path: 'payload/kv/0003.json', items: 1 }] },
  ]);
  const fin = await finishArchive(APORT, env.token, opId);
  assert.equal(fin.status, 200, fin.text);
  assert.equal(fin.json.ok, true);
  assert.equal(fin.json.fileName, 'Ekspertiza-manual-2026-12-26.ekpz');
  assert.equal(fin.json.photosIncluded, false);
  const filePath = fin.json.filePath;
  assert.ok(fs.existsSync(filePath));
  const fileBuf = await fsp.readFile(filePath);
  assert.equal(sha256(fileBuf), fin.json.archiveSha256);
  assert.equal(fileBuf.length, fin.json.size);
  assert.deepEqual(fs.readdirSync(env.backupDir).filter((n) => n.endsWith('.part')), []);

  const ver = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(fin.json.fileId)}`, { token: env.token });
  assert.equal(ver.status, 200, ver.text);
  assert.equal(ver.json.ok, true);
  assert.equal(ver.json.valid, true, JSON.stringify(ver.json.errors));
  assert.deepEqual(ver.json.errors, []);
  assert.equal(ver.json.counts.entries, 4);
  assert.equal(ver.json.rawBytes > 0, true);

  const man = await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(fin.json.fileId)}`, { token: env.token });
  assert.equal(man.status, 200, man.text);
  const m = man.json.manifest;
  assert.equal(m.format, 'ekspertiza-archive');
  assert.equal(m.schema, 1);
  assert.equal(m.scope, 'full-backup');
  assert.equal(m.kind, 'backup');
  assert.equal(m.category, 'manual');
  assert.equal(m.slot, '2026-12-26');
  assert.equal(m.source.snapshotFormat, 'ekspertiza-backup');
  assert.equal(m.source.snapshotVersion, 5);
  assert.equal(m.source.photosIncluded, false);
  assert.equal(m.counts.kvEntries, 3);
  assert.equal(m.entries.length, 4);
  // entries must be sorted by path and contain store/deflate methods as actually used
  const paths = m.entries.map((e) => e.path);
  assert.deepEqual(paths, [...paths].sort());
  assert.equal(m.entries.find((e) => e.path === 'payload/kv/0002.json').method, 'store');
  assert.equal(m.entries.find((e) => e.path === 'payload/kv/0001.json').method, 'deflate');
  for (const e of m.entries) {
    assert.equal(/^[0-9a-f]{64}$/.test(e.sha256), true);
    assert.ok(e.size > 0 && e.compressedSize >= 0);
  }
  assert.equal(/^[0-9a-f]{64}$/.test(m.integrity.payloadSha256), true);

  const list = await api(APORT, 'GET', '/api/archive/list', { token: env.token });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.json.backups.length, 1);
  assert.equal(list.json.archives.length, 0);
  assert.equal(list.json.backups[0].fileId, fin.json.fileId);
  assert.equal(list.json.backups[0].manifestSha256, fin.json.manifestSha256);

  // minimal archive with only payload/format.json (empty kv/photos) is valid too
  const min = await beginArchive(APORT, env.token, { scope: 'full-backup', category: 'daily', slot: '2026-12-27', photosIncluded: false, createdAt: '2026-12-27T12:00:00.000Z' });
  let e = await putEntry(APORT, env.token, min.operationId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
  assert.equal(e.status, 200, e.text);
  const minFin = await finishArchive(APORT, env.token, min.operationId);
  assert.equal(minFin.status, 200, minFin.text);
  const minVer = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(minFin.json.fileId)}`, { token: env.token });
  assert.equal(minVer.json.valid, true, JSON.stringify(minVer.json.errors));

  // archive without payload/format.json is rejected as invalid (empty/incomplete)
  const badBegin = await beginArchive(APORT, env.token, { scope: 'full-backup', category: 'manual', slot: '2026-12-28', photosIncluded: false });
  const badFin = await finishArchive(APORT, env.token, badBegin.operationId);
  assert.equal(badFin.status, 400, badFin.text);
  assert.equal(badFin.json.error.code, 'missing_format');
  assert.deepEqual(fs.readdirSync(env.backupDir).filter((n) => n.includes('.part')), []);
});

test('P1 archive: annual-archive scope, UTF-8 content, large archive streaming verify, determinism', { timeout: 180000 }, async (t) => {
  const env = await makeArchiveEnv(t);
  await startArchiveServer(t, env);
  // annual archive with order shard + Unicode
  const b = await beginArchive(APORT, env.token, {
    scope: 'annual-archive', kind: 'annual-archive', category: 'annual-archive', year: 2025,
    photosIncluded: true, createdAt: '2026-01-01T00:00:00.000Z', archivePart: 1, appVersion: '5.4.0',
  });
  const opId = b.operationId;
  assert.equal(b.fileName, 'Ekspertiza-archive-2025.ekpz');
  await putEntry(APORT, env.token, opId, 'payload/format.json', 'format', formatEntry('annual-archive', { year: 2025, photosIncluded: true }));
  const shard = {
    format: 'ekspertiza-order-shard', schema: 1,
    orders: [{
      key: '12-25', order: { broj: '12-25', vreme: '2025-12-01T10:00:00.000Z', f: { f_korisnik: 'MARKO TESTIĆ', f_model: 'VARTA TEST P0 60', f_komentar: 'ěščřžýáíé — ćčžšđ' } },
      history: [{ doc: 'EKSPERTIZA', broj: '12-25', korisnik: 'MARKO TESTIĆ', vreme: '2025-12-02T10:00:00.000Z', id: 1, f: {}, c: {}, zakljucak: 'ISPRAVAN' }],
      closed: null, prez: null,
      photos: { key: 'nalog:12-25', updated: 1767225600000, photos: [{ d: 'data:image/jpeg;base64,AAAA', w: 10, h: 10 }] },
      photoEntries: [],
    }],
  };
  await putEntry(APORT, env.token, opId, 'payload/orders/0001.json', 'order-shard', shard);
  await putMeta(APORT, env.token, opId, 'orders', [{
    key: '12-25', year: 2025, orderYear: 2025, status: 'done', closed: false, prijem: '2025-12-01',
    korisnik: 'MARKO TESTIĆ', model: 'VARTA TEST P0 60', serijski: 'P0S000012',
    documents: 1, historySnapshots: 1, photos: 1, shard: 'payload/orders/0001.json', photoEntries: [],
  }]);
  await putMeta(APORT, env.token, opId, 'order-shards', [{ path: 'payload/orders/0001.json', orders: 1 }]);
  await putMeta(APORT, env.token, opId, 'counts', { orders: 1, historySnapshots: 1, kvEntries: 0, photoRecords: 1, photos: 1 });
  const fin = await finishArchive(APORT, env.token, opId);
  assert.equal(fin.status, 200, fin.text);
  assert.match(fin.json.filePath, /Archives[\\/]2025[\\/]Ekspertiza-archive-2025\.ekpz$/);
  assert.equal(fin.json.archivePart, 1);
  const ver = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(fin.json.fileId)}`, { token: env.token });
  assert.equal(ver.json.valid, true, JSON.stringify(ver.json.errors));
  const man = await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(fin.json.fileId)}`, { token: env.token });
  assert.equal(man.json.manifest.orders[0].korisnik, 'MARKO TESTIĆ');
  assert.equal(man.json.manifest.orders[0].shard, 'payload/orders/0001.json');
  assert.equal(man.json.manifest.retention.years, 5);
  assert.equal(man.json.manifest.retention.expiresAt, new Date(2031, 0, 1, 0, 0, 0).toISOString(), 'local Jan 1 2031 midnight');

  // large archive: multiple payload entries totaling ~6 MB (compressible JSON) + streaming verify (timing sanity)
  const bl = await beginArchive(APORT, env.token, { scope: 'full-backup', category: 'manual', slot: '2026-12-29', photosIncluded: false, createdAt: '2026-12-29T00:00:00.000Z' });
  await putEntry(APORT, env.token, bl.operationId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
  const largeChunks = [];
  for (let i = 1; i <= 6; i++) {
    const items = Array.from({ length: 12000 }, (_, j) => ({ id: i * 100000 + j, doc: 'EKSPERTIZA', broj: `${j + 1}-25`, text: 'TEKST ' + (j % 100) + ' čćžšđ' }));
    const p = `payload/kv/${String(i).padStart(4, '0')}.json`;
    const res = await putEntry(APORT, env.token, bl.operationId, p, 'kv-array-chunk', { kind: 'array-chunk', key: 'istorija_ekspertiza', items });
    assert.equal(res.status, 200, res.text);
    largeChunks.push({ path: p, items: items.length });
  }
  await putMeta(APORT, env.token, bl.operationId, 'counts', { orders: 0, historySnapshots: 72000, kvEntries: 1, photoRecords: 0, photos: 0 });
  await putMeta(APORT, env.token, bl.operationId, 'kv', [{ key: 'istorija_ekspertiza', mode: 'array', chunks: largeChunks }]);
  const finLarge = await finishArchive(APORT, env.token, bl.operationId);
  assert.equal(finLarge.status, 200, finLarge.text);
  const t0 = Date.now();
  const verLarge = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(finLarge.json.fileId)}`, { token: env.token });
  const verifyMs = Date.now() - t0;
  assert.equal(verLarge.json.valid, true, JSON.stringify(verLarge.json.errors));
  assert.ok(verLarge.json.rawBytes > 4 * 1024 * 1024, 'large raw payload expected, got ' + verLarge.json.rawBytes);
  assert.ok(finLarge.json.size < verLarge.json.rawBytes, 'compressed archive smaller than raw');
  assert.ok(verifyMs < 30000, 'verify time sane: ' + verifyMs);

  // determinism: same entries + createdAt => same manifest bytes/payload hash/archive bytes
  const mk = async (slot) => {
    const bb = await beginArchive(APORT, env.token, { scope: 'full-backup', category: 'manual', slot, photosIncluded: false, createdAt: '2026-12-30T00:00:00.000Z', appVersion: '5.4.0' });
    await putEntry(APORT, env.token, bb.operationId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
    await putEntry(APORT, env.token, bb.operationId, 'payload/kv/0001.json', 'kv-entry', { kind: 'entry', key: 'x', value: 'deterministic čćžšđ' });
    await putMeta(APORT, env.token, bb.operationId, 'counts', { orders: 0, historySnapshots: 0, kvEntries: 1, photoRecords: 0, photos: 0 });
    await putMeta(APORT, env.token, bb.operationId, 'kv', [{ key: 'x', mode: 'entry', chunks: [{ path: 'payload/kv/0001.json' }] }]);
    return await finishArchive(APORT, env.token, bb.operationId);
  };
  const f1 = await mk('det');
  const f2 = await mk('det');
  assert.equal(f2.status, 200, f2.text);
  const b1 = await fsp.readFile(f1.json.filePath), b2 = await fsp.readFile(f2.json.filePath);
  assert.equal(f1.json.manifestSha256, f2.json.manifestSha256);
  assert.equal(f1.json.archiveSha256, f2.json.archiveSha256, 'deterministic archive bytes for identical input/createdAt');
  assert.ok(b1.equals(b2));
});

test('P1 archive: limits/security (path traversal, absolute, duplicate, malformed/truncated/encrypted/bomb/tamper) and cancel', { timeout: 120000 }, async (t) => {
  const env = await makeArchiveEnv(t);
  await startArchiveServer(t, env);
  const b = await beginArchive(APORT, env.token, { scope: 'full-backup', category: 'manual', slot: '2026-12-26', photosIncluded: false });
  const opId = b.operationId;
  let e = await putEntry(APORT, env.token, opId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
  assert.equal(e.status, 200);
  // duplicate
  e = await putEntry(APORT, env.token, opId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
  assert.equal(e.status, 409, e.text);
  assert.equal(e.json.error.code, 'duplicate_entry');
  // traversal / absolute / non-allowlisted paths
  for (const badPath of ['../evil.json', '/evil.json', 'payload/../x.json', 'payload\\x.json', 'other/x.json', 'payload/kv/1.json', 'payload/kv/00001.json/x.json', 'C:/x.json']) {
    const r = await putEntry(APORT, env.token, opId, badPath, 'kv-entry', { kind: 'entry', key: 'x', value: 1 });
    assert.ok(r.status >= 400 && r.status < 500, `must reject path ${badPath} got ${r.status} ${r.text}`);
  }
  // reserved manifest path rejected
  const rm = await putEntry(APORT, env.token, opId, 'archive-manifest.json', 'format', { x: 1 });
  assert.equal(rm.status, 400);
  // unauthorized / wrong origin
  let r = await api(APORT, 'GET', '/api/archive/list', { token: 'wrong' });
  assert.equal(r.status, 403);
  r = await api(APORT, 'GET', '/api/archive/list', { token: env.token, headers: { Origin: 'http://evil.example' } });
  assert.equal(r.status, 403);
  // cancel cleans temp and prevents finish
  r = await api(APORT, 'POST', '/api/archive/cancel', { token: env.token, body: { operationId: opId } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.canceled, true);
  assert.deepEqual(fs.readdirSync(env.backupDir).filter((n) => n.includes('.part')), []);
  const finAfterCancel = await finishArchive(APORT, env.token, opId);
  assert.equal(finAfterCancel.status, 409);

  // Create valid index entries pointing to crafted files and run verify: raw malformed ZIP vectors must be rejected.
  const inject = async (id, buf) => {
    const p = path.join(env.backupDir, `${id}.ekpz`);
    await fsp.writeFile(p, buf);
    await injectIndexItem(env, 'backups', {
      fileId: id, archiveId: id, fileName: path.basename(p), filePath: p, scope: 'full-backup', kind: 'backup', category: 'manual',
      slot: '2026-12-26', createdAt: '2026-12-26T00:00:00.000Z', size: buf.length, archiveSha256: sha256(buf),
      manifestSha256: '', counts: {}, retention: { years: null, permanent: true, expiresAt: null }, status: 'active',
    });
    const v = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(id)}`, { token: env.token });
    assert.equal(v.status, 200, v.text);
    assert.equal(v.json.valid, false, `${id} must be rejected`);
    assert.ok(v.json.errors.length > 0);
    return v.json;
  };
  // truncated / malformed
  await inject('malformed', Buffer.from('not a zip'));
  const valid = await createMinimalFullBackup(APORT, env.token, { slot: '2026-12-26' });
  const validBuf = await fsp.readFile(valid.finish.filePath);
  await inject('truncated', validBuf.subarray(0, Math.floor(validBuf.length / 2)));
  // encrypted flag set on an entry
  await inject('encrypted', rawZip([{ name: 'archive-manifest.json', data: '{}', flags: 0x0801, method: 0 }]));
  // path traversal inside ZIP
  const pv = await inject('traversalzip', rawZip([{ name: 'archive-manifest.json', data: '{}' }, { name: '../evil.json', data: '{}' }]));
  assert.ok(pv.errors.some((x) => /putanj|allowlist|Nedozvoljena/i.test(x)));
  // duplicate names in ZIP
  await inject('dupzip', rawZip([{ name: 'archive-manifest.json', data: '{}' }, { name: 'payload/format.json', data: '{}' }, { name: 'payload/format.json', data: '{}' }]));
  // zip bomb ratio: tiny deflate stream claiming huge uncompressed size
  const zeros = Buffer.alloc(1024 * 1024, 0);
  const def = zlib.deflateRawSync(zeros, { level: 9 });
  const bomb = rawZip([{ name: 'archive-manifest.json', data: '{}' }, { name: 'payload/kv/0001.json', data: zeros, raw: def, method: 8, size: 4 * 1024 * 1024, compSize: def.length }]);
  const bombRes = await inject('zipbomb', bomb);
  assert.ok(bombRes.errors.some((x) => /bomb|odnos/i.test(x)), JSON.stringify(bombRes.errors));
  // entry over size limit claimed in central directory
  await inject('oversize', rawZip([{ name: 'archive-manifest.json', data: '{}' }, { name: 'payload/kv/0001.json', data: '{}', size: 300 * 1024 * 1024, method: 0 }]));
  // tampered valid archive payload byte => SHA mismatch (stored format entry so plaintext is locatable)
  const tb = await beginArchive(APORT, env.token, { scope: 'full-backup', category: 'manual', slot: '2026-12-26', photosIncluded: false, createdAt: '2026-12-26T12:00:00.000Z' });
  await putEntry(APORT, env.token, tb.operationId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }), 'store');
  await putMeta(APORT, env.token, tb.operationId, 'counts', { orders: 0, historySnapshots: 0, kvEntries: 0, photoRecords: 0, photos: 0 });
  const tf = await finishArchive(APORT, env.token, tb.operationId);
  assert.equal(tf.status, 200, tf.text);
  const tampered = Buffer.from(await fsp.readFile(tf.json.filePath));
  const idx = tampered.indexOf(Buffer.from('ekspertiza-payload'));
  assert.ok(idx > 0);
  tampered[idx] ^= 1;
  const p2 = path.join(env.backupDir, 'tampered.ekpz');
  await fsp.writeFile(p2, tampered);
  await injectIndexItem(env, 'backups', {
    fileId: 'tampered', archiveId: 'tampered', fileName: 'tampered.ekpz', filePath: p2, scope: 'full-backup', kind: 'backup', category: 'manual',
    slot: '2026-12-26', createdAt: '2026-12-26T00:00:00.000Z', size: tampered.length, archiveSha256: valid.finish.archiveSha256,
    manifestSha256: valid.finish.manifestSha256, counts: {}, status: 'active',
  });
  const tv = await api(APORT, 'GET', '/api/archive/verify?fileId=tampered', { token: env.token });
  assert.equal(tv.json.valid, false);
  // manifest tamper: wrong manifestSha in index is detected
  await injectIndexItem(env, 'backups', {
    fileId: 'wrongmanifest', archiveId: 'wrongmanifest', fileName: 'x.ekpz', filePath: valid.finish.filePath, scope: 'full-backup', kind: 'backup', category: 'manual',
    slot: '2026-12-26', createdAt: '2026-12-26T00:00:00.000Z', size: valid.finish.size, archiveSha256: valid.finish.archiveSha256,
    manifestSha256: '0'.repeat(64), counts: {}, retention: {}, status: 'active',
  });
  const wv = await api(APORT, 'GET', '/api/archive/verify?fileId=wrongmanifest', { token: env.token });
  assert.equal(wv.json.valid, false);
  assert.ok(wv.json.errors.some((x) => /manifestSha256/i.test(x)));

  // missing entry: valid ZIP with manifest entry referencing payload/format.json that is absent
  const manifestOnly = Buffer.from(JSON.stringify({
    format: 'ekspertiza-archive', schema: 1, container: { type: 'zip', methods: ['deflate', 'store'] }, scope: 'full-backup', kind: 'backup',
    category: 'manual', slot: '2026-12-26', year: null, createdAt: '2026-12-26T00:00:00.000Z', appVersion: '5.4.0', launcherVersion: '5.3.1',
    source: { snapshotFormat: 'ekspertiza-backup', snapshotVersion: 5, photosIncluded: false },
    compression: { entryMethod: 'deflate-or-store', deflateLevel: 6 },
    counts: { orders: 0, historySnapshots: 0, kvEntries: 0, photoRecords: 0, photos: 0, entries: 0 },
    retention: { years: null, permanent: false, expiresAt: null }, kv: [], photos: { included: false, batches: [] },
    entries: [{ path: 'payload/format.json', type: 'format', size: 1, compressedSize: 1, method: 'store', sha256: 'a'.repeat(64) }],
    integrity: { payloadSha256: 'b'.repeat(64) },
  }), 'utf8');
  await inject('missingentry', rawZip([{ name: 'archive-manifest.json', data: manifestOnly, method: 0 }]));
  const me = await inject('missingentry2', rawZip([{ name: 'archive-manifest.json', data: manifestOnly, method: 0 }]));
  assert.ok(me.errors.some((x) => /nedostaje|missing|entry/i.test(x)), JSON.stringify(me.errors));

  // Strict JSON: duplicate object keys rejected on manifest and on payload entry
  await inject('dupjson', rawZip([{ name: 'archive-manifest.json', data: '{"format":"ekspertiza-archive","format":"x"}', method: 0 }]));
  const dbg = await beginArchive(APORT, env.token, { scope: 'full-backup', category: 'manual', slot: '2026-12-31', photosIncluded: false });
  await putEntry(APORT, env.token, dbg.operationId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
  await putEntry(APORT, env.token, dbg.operationId, 'payload/kv/0001.json', 'kv-entry', '{"kind":"entry","key":"x","key":"y","value":1}', 'store');
  await putMeta(APORT, env.token, dbg.operationId, 'counts', { orders: 0, historySnapshots: 0, kvEntries: 1, photoRecords: 0, photos: 0 });
  await putMeta(APORT, env.token, dbg.operationId, 'kv', [{ key: 'x', mode: 'entry', chunks: [{ path: 'payload/kv/0001.json' }] }]);
  const dbgFin = await finishArchive(APORT, env.token, dbg.operationId);
  assert.equal(dbgFin.status, 409, dbgFin.text);
  assert.deepEqual(fs.readdirSync(env.backupDir).filter((n) => n.includes('.part')), []);

  // UTF-8 flag (bit 11) missing -> rejected
  const noUtf8 = await inject('noutf8', rawZip([{ name: 'archive-manifest.json', data: '{}', method: 0, flags: 0 }]));
  assert.ok(noUtf8.errors.some((x) => /UTF-8/i.test(x)), JSON.stringify(noUtf8.errors));

  // ZIP64 EOCD + locator accepted (patch valid archive to ZIP64 sentinel EOCD form)
  const base = validBuf;
  const eocdPos = base.length - 22;
  assert.equal(base.readUInt32LE(eocdPos), 0x06054b50);
  const count = base.readUInt16LE(eocdPos + 10);
  const cdSize = base.readUInt32LE(eocdPos + 12);
  const cdOffset = base.readUInt32LE(eocdPos + 16);
  const z64 = Buffer.alloc(56);
  z64.writeUInt32LE(0x06064b50, 0); z64.writeBigUInt64LE(44n, 4); z64.writeUInt16LE(45, 12); z64.writeUInt16LE(45, 14);
  z64.writeBigUInt64LE(BigInt(count), 24); z64.writeBigUInt64LE(BigInt(count), 32);
  z64.writeBigUInt64LE(BigInt(cdSize), 40); z64.writeBigUInt64LE(BigInt(cdOffset), 48);
  const loc = Buffer.alloc(20);
  loc.writeUInt32LE(0x07064b50, 0); loc.writeBigUInt64LE(BigInt(eocdPos), 8); loc.writeUInt32LE(1, 16);
  const eocd = Buffer.from(base.subarray(eocdPos));
  eocd.writeUInt16LE(0xFFFF, 8); eocd.writeUInt16LE(0xFFFF, 10); eocd.writeUInt32LE(0xFFFFFFFF, 12); eocd.writeUInt32LE(0xFFFFFFFF, 16);
  const z64buf = Buffer.concat([base.subarray(0, eocdPos), z64, loc, eocd]);
  const zp = path.join(env.backupDir, 'zip64.ekpz');
  await fsp.writeFile(zp, z64buf);
  await injectIndexItem(env, 'backups', {
    fileId: 'zip64', archiveId: 'zip64', fileName: 'zip64.ekpz', filePath: zp, scope: 'full-backup', kind: 'backup', category: 'manual',
    slot: '2026-12-26', createdAt: '2026-12-26T00:00:00.000Z', size: z64buf.length, archiveSha256: sha256(z64buf),
    manifestSha256: valid.finish.manifestSha256, counts: {}, status: 'active',
  });
  const zv = await api(APORT, 'GET', '/api/archive/verify?fileId=zip64', { token: env.token });
  assert.equal(zv.json.valid, true, JSON.stringify(zv.json.errors));
});

test('P1 archive: disk full preflight and entry Content-Length limit', { timeout: 120000 }, async (t) => {
  const env = await makeArchiveEnv(t, { extraArgs: ['--archive-free-reserve-mb', '1000000000'] });
  const serve1 = await startArchiveServer(t, env);
  const r = await api(APORT, 'POST', '/api/archive/begin', { token: env.token, body: { scope: 'full-backup', category: 'manual', slot: '2026-12-26', photosIncluded: false } });
  assert.equal(r.status, 507, r.text);
  assert.equal(r.json.error.code, 'disk_full');
  assert.deepEqual(fs.existsSync(env.backupDir) ? fs.readdirSync(env.backupDir).filter((n) => n.includes('.part')) : [], []);
  await stopArchiveServer(serve1);

  // oversized entry Content-Length rejected before body upload (raw socket: headers only)
  const env2 = await makeArchiveEnv(t);
  await startArchiveServer(t, env2);
  const b = await beginArchive(APORT, env2.token, { scope: 'full-backup', category: 'manual', slot: '2026-12-26', photosIncluded: false });
  const raw = await new Promise((resolve) => {
    const sock = net.connect(APORT, '127.0.0.1', () => {
      sock.write(`POST /api/archive/entry?operationId=${encodeURIComponent(b.operationId)}&path=payload%2Fkv%2F0001.json&type=kv-entry HTTP/1.1\r\nHost: 127.0.0.1:${APORT}\r\nX-Backup-Token: ${env2.token}\r\nContent-Type: application/json\r\nContent-Length: ${300 * 1024 * 1024}\r\nConnection: close\r\n\r\n`);
    });
    let out = '';
    sock.on('data', (d) => { out += d.toString('utf8'); });
    sock.on('end', () => resolve(out));
    sock.on('error', () => resolve(out));
    setTimeout(() => { try { sock.destroy(); } catch {} resolve(out); }, 4000);
  });
  assert.match(raw, /^HTTP\/1\.1 413/);
  assert.match(raw, /too_large/);
  // operation still usable after rejected entry? It remains active; cancel it
  const cancel = await api(APORT, 'POST', '/api/archive/cancel', { token: env2.token, body: { operationId: b.operationId } });
  assert.equal(cancel.status, 200);
});

test('P1 app streaming iterators: KV chunking, photo batching/parts, bounded streaming from IndexedDB', { timeout: 120000 }, async (t) => {
  const env = await makeArchiveEnv(t);
  await startArchiveServer(t, env);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;
  await openApp(browser, serverLike(), { dataset: 'small', freeze: true });
  const r = await page.evaluate(`(async () => {
    const A = EK.storage.archives;
    const out = {};
    // Pure KV chunking: arrays preserve order, objects preserve key order, Unicode preserved
    const arr = Array.from({ length: 25 }, (_, i) => ({ id: i, text: 'čćžšđ-' + i, pad: 'x'.repeat(40) }));
    const obj = {}; for (let i = 0; i < 15; i++) obj['k' + i] = 'v' + i + '-čćžšđ';
    const chunks = A.buildKvChunks([{ key: 'arr', value: arr }, { key: 'obj', value: obj }, { key: 'scalar', value: 7 }, { key: 'emptyArr', value: [] }], 120);
    const arrChunks = chunks.filter((c) => c.key === 'arr');
    const objChunks = chunks.filter((c) => c.key === 'obj');
    out.chunks = { total: chunks.length, arrChunks: arrChunks.length, objChunks: objChunks.length, emptyArr: chunks.some((c) => c.key === 'emptyArr' && c.chunk.items.length === 0), scalar: chunks.find((c) => c.key === 'scalar').json };
    out.reconArr = arrChunks.flatMap((c) => c.chunk.items);
    out.reconObj = Object.fromEntries(objChunks.flatMap((c) => c.chunk.items));
    out.maxKvChunk = Math.max(...chunks.map((c) => c.size));
    // Photo batching and splitting
    const recs = [
      { key: 'nalog:a', updated: 1, photos: [{ d: 'data:image/jpeg;base64,' + 'A'.repeat(80), w: 1, h: 1 }] },
      { key: 'nalog:b', updated: 2, photos: [{ d: 'data:image/jpeg;base64,' + 'B'.repeat(600), w: 2, h: 2 }, { d: 'data:image/jpeg;base64,' + 'C'.repeat(600), w: 3, h: 3 }, { d: 'data:image/jpeg;base64,' + 'D'.repeat(600), w: 4, h: 4 }] },
    ];
    const pchunks = A.buildPhotoChunks(recs, 500);
    out.photoChunks = pchunks.map((c) => ({ kind: c.kind, key: c.key, part: c.chunk.part || null, parts: c.chunk.parts || null, n: c.chunk.photos ? c.chunk.photos.length : (c.chunk.records ? c.chunk.records.length : 0), size: c.size }));
    const parts = pchunks.filter((c) => c.kind === 'photo-part' && c.key === 'nalog:b').sort((a, b) => a.chunk.part - b.chunk.part);
    out.reconPhotos = parts.flatMap((c) => c.chunk.photos).map((p) => [p.w, p.h, p.d.length]);
    // Streaming over real IndexedDB: controlled one-record-at-a-time iteration
    const keys = await EkspertizaDB.kvKeys();
    const streamed = []; for await (const c of A.streamKvChunks(1024 * 1024)) streamed.push({ kind: c.kind, key: c.key, size: c.size });
    out.stream = { keyCount: keys.length, chunkCount: streamed.length, keys: [...new Set(streamed.map((x) => x.key))] };
    const photoChunks = []; for await (const c of A.streamPhotoChunks(1024 * 1024)) photoChunks.push({ kind: c.kind, key: c.key, size: c.size });
    out.photos = photoChunks;
    // verify all chunk JSON parses and max size bounded for target 1 MiB except single oversized item
    out.allParse = chunks.every((c) => { try { JSON.parse(c.json); return true; } catch { return false; } });
    return out;
  })()`);
  assert.equal(r.allParse, true);
  assert.ok(r.chunks.arrChunks > 1 && r.chunks.objChunks > 1, 'arrays/objects split into multiple chunks: ' + JSON.stringify(r.chunks));
  assert.deepEqual(r.reconArr, Array.from({ length: 25 }, (_, i) => ({ id: i, text: 'čćžšđ-' + i, pad: 'x'.repeat(40) })));
  assert.deepEqual(r.reconObj, Object.fromEntries(Array.from({ length: 15 }, (_, i) => ['k' + i, 'v' + i + '-čćžšđ'])));
  assert.equal(r.chunks.scalar, JSON.stringify({ kind: 'entry', key: 'scalar', value: 7 }));
  assert.equal(r.chunks.emptyArr, true);
  assert.ok(r.maxKvChunk < 400, 'target chunk bounded: ' + r.maxKvChunk);
  assert.ok(r.photoChunks.some((c) => c.kind === 'photo-batch'));
  assert.ok(r.photoChunks.some((c) => c.kind === 'photo-part' && c.parts >= 2));
  assert.equal(r.reconPhotos.length, 3);
  assert.deepEqual(r.reconPhotos.map((p) => p[0]), [2, 3, 4]);
  assert.ok(r.stream.keyCount >= 16);
  assert.equal(r.stream.keys.length, r.stream.keyCount, 'all kv keys streamed');
  assert.ok(r.stream.chunkCount >= r.stream.keyCount);
  assert.ok(r.photos.length >= 1 && r.photos[0].key === 'nalog:12-26');
});
