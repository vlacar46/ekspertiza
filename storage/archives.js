'use strict';
/* v5.4.0 archives: streaming chunk builders over IndexedDB (bounded memory; no whole-DB materialization). */
(function () {
  const EK = window.Ekspertiza = window.Ekspertiza || {};
  const SHARD_TARGET_BYTES = 8 * 1024 * 1024;
  const SHARD_MAX_ORDERS = 250;
  const MAX_ENTRY_UNCOMPRESSED = 256 * 1024 * 1024;
  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function jsonBytes(v) {
    const s = JSON.stringify(v);
    if (encoder) return encoder.encode(s);
    return new Uint8Array(s.length);
  }
  function byteLen(v) { return jsonBytes(v).length; }
  function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  /* Split one kv record into logical chunks (spec 3.2.1). Yields {kind, key, chunk, json, size}. */
  function * chunkKvRecord(rec, targetBytes) {
    const key = String(rec.key);
    const value = rec.value;
    const target = Math.max(64, targetBytes || SHARD_TARGET_BYTES);
    if (Array.isArray(value)) {
      if (!value.length) {
        const chunk = { kind: 'array-chunk', key, items: [] };
        const json = JSON.stringify(chunk);
        yield { kind: 'kv-array-chunk', key, chunk, json, size: byteLen(json) };
        return;
      }
      let items = [], bytes = 0;
      for (const item of value) {
        const ib = byteLen(item) + 2;
        if (items.length && bytes + ib > target) {
          const chunk = { kind: 'array-chunk', key, items };
          const json = JSON.stringify(chunk);
          yield { kind: 'kv-array-chunk', key, chunk, json, size: byteLen(json) };
          items = []; bytes = 0;
        }
        if (ib > MAX_ENTRY_UNCOMPRESSED) throw new Error('KV element prelazi maksimalnu velicinu entry-ja: ' + key);
        items.push(item); bytes += ib;
      }
      if (items.length) {
        const chunk = { kind: 'array-chunk', key, items };
        const json = JSON.stringify(chunk);
        yield { kind: 'kv-array-chunk', key, chunk, json, size: byteLen(json) };
      }
      return;
    }
    if (isPlainObject(value)) {
      const keys = Object.keys(value);
      if (!keys.length) {
        const chunk = { kind: 'object-chunk', key, items: [] };
        const json = JSON.stringify(chunk);
        yield { kind: 'kv-object-chunk', key, chunk, json, size: byteLen(json) };
        return;
      }
      let items = [], bytes = 0;
      for (const k of keys) {
        const pair = [k, value[k]];
        const ib = byteLen(pair) + 2;
        if (items.length && bytes + ib > target) {
          const chunk = { kind: 'object-chunk', key, items };
          const json = JSON.stringify(chunk);
          yield { kind: 'kv-object-chunk', key, chunk, json, size: byteLen(json) };
          items = []; bytes = 0;
        }
        if (ib > MAX_ENTRY_UNCOMPRESSED) throw new Error('KV element prelazi maksimalnu velicinu entry-ja: ' + key);
        items.push(pair); bytes += ib;
      }
      if (items.length) {
        const chunk = { kind: 'object-chunk', key, items };
        const json = JSON.stringify(chunk);
        yield { kind: 'kv-object-chunk', key, chunk, json, size: byteLen(json) };
      }
      return;
    }
    const chunk = { kind: 'entry', key, value };
    const json = JSON.stringify(chunk);
    if (byteLen(json) > MAX_ENTRY_UNCOMPRESSED) throw new Error('KV zapis prelazi maksimalnu velicinu entry-ja: ' + key);
    yield { kind: 'kv-entry', key, chunk, json, size: byteLen(json) };
  }

  function buildKvChunks(records, targetBytes) {
    const out = [];
    for (const rec of records || []) for (const c of chunkKvRecord(rec, targetBytes)) out.push(c);
    return out;
  }

  async function * streamKvChunks(targetBytes) {
    if (!window.EkspertizaDB || typeof EkspertizaDB.streamKvRecords !== 'function') throw new Error('IndexedDB streaming nije dostupan.');
    for await (const rec of EkspertizaDB.streamKvRecords()) {
      for (const c of chunkKvRecord(rec, targetBytes)) yield c;
    }
  }

  /* Split photo records into photo-batch chunks / photo-part chunks (spec 3.2.2). */
  function * chunkPhotoRecord(rec, targetBytes) {
    const target = Math.max(64, targetBytes || 4 * 1024 * 1024);
    const recJson = JSON.stringify(rec);
    if (byteLen(recJson) <= target) {
      const batch = { kind: 'photo-batch', records: [rec] };
      const json = JSON.stringify(batch);
      yield { kind: 'photo-batch', key: rec.key, chunk: batch, json, size: byteLen(json) };
      return;
    }
    const photos = Array.isArray(rec.photos) ? rec.photos : [];
    if (!photos.length) {
      const batch = { kind: 'photo-batch', records: [rec] };
      const json = JSON.stringify(batch);
      yield { kind: 'photo-batch', key: rec.key, chunk: batch, json, size: byteLen(json) };
      return;
    }
    // Pre-split into groups bounded by target; never split a single photo object.
    const groups = [];
    let cur = [], curBytes = 0;
    for (const p of photos) {
      const pb = byteLen(p) + 2;
      if (pb > MAX_ENTRY_UNCOMPRESSED) throw new Error('Fotografija prelazi maksimalnu velicinu entry-ja: ' + rec.key);
      if (cur.length && curBytes + pb > target) { groups.push(cur); cur = []; curBytes = 0; }
      cur.push(p); curBytes += pb;
    }
    if (cur.length) groups.push(cur);
    const parts = groups.length;
    for (let i = 0; i < parts; i++) {
      const chunk = { kind: 'photo-part', key: rec.key, part: i + 1, parts, photos: groups[i] };
      if (Object.prototype.hasOwnProperty.call(rec, 'updated')) chunk.updated = rec.updated;
      const json = JSON.stringify(chunk);
      if (byteLen(json) > MAX_ENTRY_UNCOMPRESSED) throw new Error('Photo deo prelazi maksimalnu velicinu entry-ja: ' + rec.key);
      yield { kind: 'photo-part', key: rec.key, chunk, json, size: byteLen(json) };
    }
  }

  function buildPhotoChunks(records, targetBytes) {
    const out = [];
    for (const rec of records || []) for (const c of chunkPhotoRecord(rec, targetBytes)) out.push(c);
    return out;
  }

  async function * streamPhotoChunks(targetBytes) {
    if (!window.EkspertizaDB || typeof EkspertizaDB.streamPhotoRecords !== 'function') throw new Error('IndexedDB photo streaming nije dostupan.');
    for await (const rec of EkspertizaDB.streamPhotoRecords()) {
      for (const c of chunkPhotoRecord(rec, targetBytes)) yield c;
    }
  }

  /* Group small photo records into photo-batch chunks up to target (bounded memory). */
  function groupPhotoBatches(records, targetBytes) {
    const target = Math.max(64, targetBytes || 4 * 1024 * 1024);
    const batches = []; let cur = [], curBytes = 0;
    for (const rec of records || []) {
      const rb = byteLen(rec) + 2;
      if (cur.length && curBytes + rb > target) { batches.push({ kind: 'photo-batch', records: cur }); cur = []; curBytes = 0; }
      cur.push(rec); curBytes += rb;
    }
    if (cur.length) batches.push({ kind: 'photo-batch', records: cur });
    return batches;
  }

  EK.storage = EK.storage || {};
  EK.storage.archives = {
    SHARD_TARGET_BYTES, SHARD_MAX_ORDERS, MAX_ENTRY_UNCOMPRESSED, MAX_TOTAL_UNCOMPRESSED: 16 * 1024 * 1024 * 1024,
    jsonBytes, byteLen, isPlainObject, chunkKvRecord, buildKvChunks, streamKvChunks,
    chunkPhotoRecord, buildPhotoChunks, streamPhotoChunks, groupPhotoBatches
  };
})();
