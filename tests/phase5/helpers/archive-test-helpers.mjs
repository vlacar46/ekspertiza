// Shared helpers for v5.4.0 Phase 5 tests (.ekpz archive service). Uses only synthetic/temp data.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  PROJECT_ROOT, makeTemp, writeConfig, spawnServe, stopChild, waitPortFree, cleanTemp,
} from '../../phase3/launcher-helpers.mjs';

export const APORT = Number(process.env.EKP_ARCHIVE_TEST_PORT || 18080);

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const utf8 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v), 'utf8');

export async function makeArchiveEnv(t, { config = {}, backupDirName = 'backups', extraArgs = [], backupDir = null } = {}) {
  const temp = await makeTemp('ekp-v54-');
  t.after(() => cleanTemp(temp));
  const state = path.join(temp, 'state');
  const dir = backupDir || path.join(temp, backupDirName);
  const cfg = path.join(temp, 'launcher.config.json');
  const token = 'v54-' + crypto.randomBytes(12).toString('hex');
  await writeConfig(cfg, {
    UpdateManifestUrl: '', TrustedPublicKeyPath: '', StateDir: state, Port: APORT,
    BridgeUrl: 'http://127.0.0.1:9', BridgeDataDir: path.join(temp, 'bridge-data'),
    BackupDirectory: dir, AutoBackup: false, BackupKeep: 30, BackupIncludePhotos: true, BackupAutoRotate: true,
    ArchiveV54: true,
    ...config,
  });
  const common = [
    '--root', PROJECT_ROOT, '--state', state, '--config', cfg, '--port', String(APORT),
    '--instance-id', 'v54-' + crypto.createHash('sha256').update(state).digest('hex').slice(0, 12),
    '--no-desktop-shortcut', '--no-startup-update',
    '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data'),
    '--backup-token', token, '--backup-tick-ms', '200', '--backup-retry-seconds', '1', '--backup-timeout-seconds', '25',
    '--archive-v54', '--archive-tick-ms', '150',
    ...extraArgs,
  ];
  return { temp, state, backupDir: dir, cfg, token, common, port: APORT };
}

export async function startArchiveServer(t, env) {
  await waitPortFree(APORT, 5000);
  const serve = await spawnServe(env.common, { timeout: 25000 });
  if (!serve.result || serve.result.ok !== true || serve.result.code !== 'listening') {
    throw new Error('Archive server did not start: ' + JSON.stringify(serve.result));
  }
  t.after(async () => {
    try { await stopChild(serve.child); } catch {}
    try { await fsp.unlink(serve.resultPath); } catch {}
    await waitPortFree(APORT, 5000);
  });
  return serve;
}
export async function stopArchiveServer(serve) {
  if (!serve) return;
  try { await stopChild(serve.child); } catch {}
  try { await fsp.unlink(serve.resultPath); } catch {}
  await waitPortFree(APORT, 5000);
}

export async function api(port, method, apiPath, { token, body = null, headers = {}, rawBody = null } = {}) {
  if (port === undefined || port === null) port = APORT;
  const h = { ...headers };
  if (token) h['X-Backup-Token'] = token;
  let b = rawBody;
  if (rawBody == null && body != null) {
    if (Buffer.isBuffer(body) || typeof body === 'string') b = body;
    else { b = JSON.stringify(body); if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json'; }
  }
  const res = await fetch(`http://127.0.0.1:${port}${apiPath}`, { method, headers: h, body: b });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

export function formatEntry(scope, { year = null, photosIncluded = false } = {}) {
  return {
    format: 'ekspertiza-payload', schema: 1, scope, createdAt: '2026-12-26T12:00:00.000Z', year,
    source: { snapshotFormat: 'ekspertiza-backup', snapshotVersion: 5, photosIncluded },
  };
}

export async function beginArchive(port, token, body) {
  const r = await api(port, 'POST', '/api/archive/begin', { token, body });
  if (r.status !== 200 || !r.json || !r.json.ok) throw new Error('begin failed: ' + r.text);
  return r.json;
}

export async function putEntry(port, token, opId, entryPath, type, data, method = '') {
  const buf = Buffer.isBuffer(data) ? data : utf8(data);
  const q = `operationId=${encodeURIComponent(opId)}&path=${encodeURIComponent(entryPath)}${type ? '&type=' + encodeURIComponent(type) : ''}${method ? '&method=' + encodeURIComponent(method) : ''}`;
  const res = await fetch(`http://127.0.0.1:${port}/api/archive/entry?${q}`, {
    method: 'POST', headers: { 'X-Backup-Token': token, 'Content-Type': 'application/json' }, body: buf,
  });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

export async function putMeta(port, token, opId, name, obj) {
  return await api(port, 'POST', `/api/archive/meta?operationId=${encodeURIComponent(opId)}&name=${encodeURIComponent(name)}`, { token, body: obj });
}

export async function finishArchive(port, token, opId) {
  return await api(port, 'POST', '/api/archive/finish', { token, body: { operationId: opId } });
}

export async function createMinimalFullBackup(port, token, { category = 'manual', slot = '2026-12-26', createdAt = '2026-12-26T12:00:00.000Z', photosIncluded = false, year = 0, kvEntries = [], photosIncludedPayload = false } = {}) {
  const begin = await beginArchive(port, token, { scope: 'full-backup', kind: 'backup', category, slot, year, photosIncluded, createdAt, appVersion: '5.4.0' });
  const opId = begin.operationId;
  const e1 = await putEntry(port, token, opId, 'payload/format.json', 'format', formatEntry('full-backup', { year: category === 'annual' ? year || null : null, photosIncluded: photosIncludedPayload || photosIncluded }));
  if (e1.status !== 200) throw new Error('format entry failed: ' + e1.text);
  let seq = 1;
  const kvChunks = [];
  for (const item of kvEntries) {
    const p = `payload/kv/${String(seq++).padStart(4, '0')}.json`;
    const kind = Array.isArray(item.value) ? 'array' : (item.value && typeof item.value === 'object' ? 'object' : 'entry');
    const e = await putEntry(port, token, opId, p, kind === 'array' ? 'kv-array-chunk' : kind === 'object' ? 'kv-object-chunk' : 'kv-entry', item.body || item);
    if (e.status !== 200) throw new Error('kv entry failed: ' + e.text);
    kvChunks.push({ key: item.key || 'test', mode: kind, chunks: [{ path: p, sha256: e.json.sha256, size: e.json.size }] });
  }
  await putMeta(port, token, opId, 'counts', { orders: 0, historySnapshots: 0, kvEntries: kvEntries.length, photoRecords: 0, photos: 0 });
  await putMeta(port, token, opId, 'kv', kvChunks);
  const fin = await finishArchive(port, token, opId);
  if (fin.status !== 200 || !fin.json || !fin.json.ok) throw new Error('finish failed: ' + fin.text);
  return { begin, finish: fin.json, opId };
}

export function rawZip(entries, { comment = '' } = {}) {
  // Minimal raw ZIP writer for malformed/security test vectors (stored/deflate, arbitrary flags/names/sizes).
  const local = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data || ''), 'utf8');
    const comp = e.raw || data;
    const method = e.method == null ? 0 : e.method;
    const flags = e.flags == null ? 0x0800 : e.flags;
    const crc = e.crc == null ? 0 : e.crc;
    const compSize = e.compSize == null ? comp.length : e.compSize;
    const size = e.size == null ? data.length : e.size;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); lh.writeUInt32LE(crc >>> 0, 14);
    lh.writeUInt32LE(compSize >>> 0, 18); lh.writeUInt32LE(size >>> 0, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    local.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x031E, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0, 14); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(compSize >>> 0, 20);
    ch.writeUInt32LE(size >>> 0, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset >>> 0, 42);
    central.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  const cmt = Buffer.from(comment, 'utf8');
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(cmt.length, 20);
  return Buffer.concat([...local, cd, eocd, cmt]);
}

export async function injectIndexItem(env, listName, item) {
  const indexPath = path.join(env.state, 'archive-index.json');
  let idx = { schema: 1, archives: [], backups: [] };
  try { idx = JSON.parse(await fsp.readFile(indexPath, 'utf8')); } catch {}
  if (!Array.isArray(idx[listName])) idx[listName] = [];
  idx[listName].push(item);
  await fsp.writeFile(indexPath, JSON.stringify(idx, null, 2), 'utf8');
}
