'use strict';
/* v5.4.0 Annual rollover + annual archive builder (P3).
   Client-side planning (orderYear / planHash / preview), streaming annual-archive upload to the
   launcher (which writes/validates .ekpz), and two-phase IndexedDB deletion with journal recovery. */
(function () {
  const EK = window.Ekspertiza = window.Ekspertiza || {};
  const K_INDEX = 'arhiva_indeks_v1';
  const K_JOURNAL = 'arhiva_journal_v1';
  const SHARD_TARGET = 8 * 1024 * 1024;
  const PHOTO_TARGET = 8 * 1024 * 1024;
  const MAX_ORDERS_PER_SHARD = 250;
  const MAX_ENTRY = 256 * 1024 * 1024;
  const encoder = new TextEncoder();

  /* ---------- synchronous SHA-256 (hex) for deterministic canonical planHash/race digests ---------- */
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  function utf8Bytes(str) { return typeof encoder.encode === 'function' ? encoder.encode(String(str)) : Uint8Array.from(unescape(encodeURIComponent(String(str))), c => c.charCodeAt(0)); }
  function sha256Hex(str) {
    const data = utf8Bytes(str);
    const len = data.length;
    const bitLen = len * 8;
    const padded = new Uint8Array((((len + 9 + 63) >> 6) << 6));
    padded.set(data); padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 4, bitLen >>> 0, false);
    dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const w15 = W[i - 15], w2 = W[i - 2];
        const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
        const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return Array.from(H, v => v.toString(16).padStart(8, '0')).join('');
  }
  function json(v) { return JSON.stringify(v === undefined ? null : v); }
  function byteLen(v) { return utf8Bytes(typeof v === 'string' ? v : json(v)).length; }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function dict(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }

  /* ---------- orderYear (D-03a, deterministic) ---------- */
  function parsePrijemYear(s) {
    const m = /^(\d{2})\.(\d{2})\.(\d{4})\.$/.exec(String(s || '').trim());
    if (!m) return null;
    const d = +m[1], mo = +m[2], y = +m[3];
    if (y < 1990 || y > 2100) return null;
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return y;
  }
  function parseBrojYear(broj) {
    const m = /^(\d+)-(\d{2})$/.exec(String(broj || '').trim());
    if (!m) return null;
    const yy = +m[2];
    return yy < 70 ? 2000 + yy : 1900 + yy;
  }
  function normKey(key, order, snaps) {
    const broj = order && order.broj ? String(order.broj) : String(key || '');
    const hist = Array.isArray(snaps) ? snaps : [];
    const latest = hist.length ? hist[hist.length - 1] : null;
    const f = order && order.f ? order.f : (latest && latest.f ? latest.f : {});
    const prijem = parsePrijemYear(f.f_d_prijem || (latest && latest.f && latest.f.f_d_prijem) || '');
    const brojY = /^\d+-\d{2}$/.test(broj) ? parseBrojYear(broj) : null;
    const vt = order && order.vreme ? order.vreme : (latest && latest.vreme ? latest.vreme : '');
    let vtimeY = null;
    if (vt) { const d = new Date(vt); if (!isNaN(d.getTime())) vtimeY = d.getFullYear(); }
    return { key: broj, prijemYear: prijem, brojYear: brojY, vtimeYear: vtimeY };
  }
  function orderYearInfo(key, order, snaps) {
    const n = normKey(key, order, snaps);
    if (!/^\d+-\d{2}$/.test(n.key)) return { year: null, ambiguous: true, reason: 'key', candidates: n };
    if (n.prijemYear && n.brojYear && n.prijemYear !== n.brojYear)
      return { year: null, ambiguous: true, reason: 'prijem_broj', candidates: n };
    const year = n.prijemYear || n.brojYear || n.vtimeYear;
    if (!year || year < 1990 || year > 2100) return { year: null, ambiguous: true, reason: 'no_year', candidates: n };
    return { year, ambiguous: false, reason: '', candidates: n };
  }

  /* ---------- order/history state (mirrors buildOrders done rules) ---------- */
  function docDone(x) {
    if (!x || x.ponisteno) return false;
    if (x.doc === 'OPRAVDANA') return !!x.f?.od;
    if (x.doc === 'REVERS') return false;
    return !!String(x.zakljucak || '').trim();
  }
  function verdict(x) { return x && x.doc === 'OPRAVDANA' ? true : (x && (x.doc === 'EKSPERTIZA' || x.doc === 'SERVISNI IZVESTAJ')) ? false : null; }
  const FINISH = ['EKSPERTIZA', 'SERVISNI IZVESTAJ', 'OPRAVDANA'];
  function orderDoneInfo(key, snaps, closedMap) {
    const docs = {};
    for (const s of snaps) {
      if (!s || !s.doc) continue;
      const p = docs[s.doc];
      if (!p || String(s.vreme || '') > String(p.vreme || '')) docs[s.doc] = s;
    }
    let fin = FINISH.filter(d => docs[d] && docDone(docs[d]));
    const vd = fin.filter(d => verdict(docs[d]) !== null);
    const vs = new Set(vd.map(d => verdict(docs[d])));
    if (vs.size > 1) {
      const last = vd.reduce((a, b) => String(docs[b].vreme || '') > String(docs[a].vreme || '') ? b : a);
      const v = verdict(docs[last]);
      fin = fin.filter(d => verdict(docs[d]) === null || verdict(docs[d]) === v);
    }
    const closed = !!closedMap[key];
    return { done: fin.length > 0 || closed, fin, docs, closed };
  }
  function parsePrijemIso(f) {
    const s = String(f && f.f_d_prijem || '').trim();
    const m = /^(\d{2})\.(\d{2})\.(\d{4})\.$/.exec(s);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  }

  function loadData() {
    return {
      nalozi: dict(EkspertizaDB.peekLocal('nalozi', {})),
      hist: Array.isArray(EkspertizaDB.peekLocal('istorija_ekspertiza', [])) ? EkspertizaDB.peekLocal('istorija_ekspertiza', []) : [],
      closed: dict(EkspertizaDB.peekLocal('nalozi_zatvoreni', {})),
      prez: dict(EkspertizaDB.peekLocal('preuzimanje', {})),
    };
  }
  function loadIndex() {
    const raw = EkspertizaDB.getLocal(K_INDEX, null);
    const idx = raw && typeof raw === 'object' ? raw : {};
    idx.schema = 1;
    if (!Array.isArray(idx.archives)) idx.archives = [];
    if (!Array.isArray(idx.restoredKeys)) idx.restoredKeys = [];
    return idx;
  }
  function restoredSetFrom(idx) {
    const s = new Set(idx.restoredKeys || []);
    for (const a of (idx.archives || [])) for (const k of (a.restoredKeys || [])) s.add(String(k));
    return s;
  }
  function archivedSetFrom(idx) {
    const s = new Set();
    for (const a of (idx.archives || [])) for (const k of (a.orderKeys || [])) s.add(String(k));
    return s;
  }
  function gatherMap(data) {
    const map = new Map();
    const ensure = (key) => { let o = map.get(key); if (!o) { o = { key, order: null, snaps: [] }; map.set(key, o); } return o; };
    for (const k of Object.keys(data.nalozi)) {
      const ord = data.nalozi[k];
      if (!ord) continue;
      const o = ensure(String(k)); o.order = ord;
    }
    for (const s of data.hist) {
      if (!s) continue;
      const key = s.broj ? String(s.broj) : '';
      if (!key) continue;
      ensure(key).snaps.push(s);
    }
    return map;
  }

  /* ---------- preview/planning ---------- */
  async function buildPlans(opts) {
    const options = opts || {};
    const now = options.now ? new Date(options.now) : new Date();
    const currentYear = options.currentYear != null ? +options.currentYear : now.getFullYear();
    const data = loadData();
    const idx = loadIndex();
    const restored = restoredSetFrom(idx);
    const existingArchived = archivedSetFrom(idx);
    const includeRestored = !!options.includeRestored;
    const onlyYear = options.year != null && options.year !== '' ? +options.year : null;
    const map = gatherMap(data);
    const leftActive = { open: 0, ambiguous: [], olderOpen: [], restored: [] };
    const buckets = new Map();
    const keys = Array.from(map.keys()).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const key of keys) {
      const rec = map.get(key);
      const info = orderYearInfo(key, rec.order, rec.snaps);
      const d = orderDoneInfo(key, rec.snaps, data.closed);
      if (!d.done) {
        leftActive.open++;
        if (info.year && info.year < currentYear) leftActive.olderOpen.push(key);
        if (info.ambiguous) leftActive.ambiguous.push(key);
        continue;
      }
      if (info.ambiguous) { leftActive.ambiguous.push(key); continue; }
      if (info.year >= currentYear) continue; // current-year done orders stay active
      if (restored.has(key) && !includeRestored) { leftActive.restored.push(key); continue; }
      if (existingArchived.has(key) && !includeRestored) continue;
      if (onlyYear != null && info.year !== onlyYear) continue;
      if (!buckets.has(info.year)) buckets.set(info.year, []);
      buckets.get(info.year).push({ key, rec, info, done: d });
    }
    const plans = [];
    for (const year of Array.from(buckets.keys()).sort((a, b) => a - b)) {
      const list = buckets.get(year).sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
      const planOrders = [];
      let rawEstimate = 0, totalHistory = 0, totalPhotos = 0, photoRecords = 0;
      for (const item of list) {
        const { key, rec } = item;
        const order = rec.order || null;
        const snaps = rec.snaps || [];
        const closedVal = data.closed[key] === undefined ? null : data.closed[key];
        const prezVal = data.prez[key] === undefined ? null : data.prez[key];
        const photoRec = await EkspertizaDB.readPhotoRecord('nalog:' + key);
        const photos = photoRec && Array.isArray(photoRec.photos) ? photoRec.photos : [];
        const orderDigest = sha256Hex(json(order));
        const historyDigest = sha256Hex(json(snaps));
        const closedDigest = sha256Hex(json(closedVal));
        const prezDigest = sha256Hex(json(prezVal));
        const photoDigest = sha256Hex(json(photoRec));
        const historyIds = snaps.map(s => (s && s.id != null ? s.id : null)).filter(x => x !== null).sort((a, b) => +a - +b);
        planOrders.push({
          key, orderYear: item.info.year, orderPresent: !!order, closed: closedVal === true,
          historyIds, historyCount: snaps.length, prez: prezVal !== null,
          photoKey: 'nalog:' + key, photoRecordPresent: photoRec !== null, photoCount: photos.length,
          orderDigest, historyDigest, closedDigest, prezDigest, photoDigest,
        });
        rawEstimate += byteLen(order) + byteLen(snaps) + byteLen(closedVal) + byteLen(prezVal) + byteLen(photoRec);
        totalHistory += snaps.length;
        if (photoRec !== null) photoRecords++;
        totalPhotos += photos.length;
      }
      const canonical = { year, orders: planOrders.map(o => ({
        key: o.key, orderYear: o.orderYear, orderPresent: o.orderPresent, closed: o.closed, historyIds: o.historyIds,
        historyCount: o.historyCount, prez: o.prez, photoKey: o.photoKey, photoRecordPresent: o.photoRecordPresent,
        photoCount: o.photoCount, orderDigest: o.orderDigest, historyDigest: o.historyDigest,
        closedDigest: o.closedDigest, prezDigest: o.prezDigest, photoDigest: o.photoDigest,
      })) };
      const planHash = sha256Hex(json(canonical));
      plans.push({
        schema: 1, year, planHash, orders: planOrders,
        leftActive: { open: leftActive.open, ambiguous: leftActive.ambiguous.slice(), olderOpen: leftActive.olderOpen.slice(), restored: leftActive.restored.slice() },
        counts: { orders: planOrders.length, historySnapshots: totalHistory, photos: totalPhotos, photoRecords },
        rawBytesEstimate: rawEstimate,
        targetDir: 'Archives/' + year + '/',
        generatedAt: now.toISOString(),
      });
    }
    return { schema: 1, currentYear, plans, leftActive };
  }

  /* ---------- launcher API helpers ---------- */
  function launcherActive() { try { return !!(window.EkspertizaBackupAgent && EkspertizaBackupAgent.launcherActive && EkspertizaBackupAgent.launcherActive()); } catch (e) { return false; } }
  function token() { try { return sessionStorage.getItem('eksp_backup_token') || ''; } catch (e) { return ''; } }
  async function api(path, opts) {
    const tok = token();
    if (!tok) throw new Error('Launcher sesija nije dostupna.');
    const init = Object.assign({ cache: 'no-store' }, opts || {});
    init.headers = Object.assign({ 'X-Backup-Token': tok }, init.headers || {});
    const res = await fetch(path, init);
    const txt = await res.text();
    let j = null; try { j = JSON.parse(txt); } catch (e) {}
    if (!res.ok || !j || j.ok === false) throw new Error((j && j.error && j.error.message) || ('HTTP ' + res.status));
    return j;
  }
  function postJson(path, body) { return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); }

  /* ---------- cancellation/progress hooks for UI ---------- */
  let busy = false, activeOperationId = '', currentPlan = null, pendingPreview = null;
  const listeners = [];
  function emit(ev) { for (const fn of listeners.slice()) { try { fn(ev); } catch (e) {} } }
  function onEvent(fn) { if (typeof fn === 'function') listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }
  async function cancelActive() {
    if (!activeOperationId) return false;
    try { await postJson('/api/archive/cancel', { operationId: activeOperationId }); emit({ type: 'canceled', operationId: activeOperationId }); return true; }
    catch (e) { return false; }
  }

  /* ---------- plan verification against current data ---------- */
  function currentPlanDigestMatches(plan, data, photosByKey, alreadyApplied) {
    for (const po of plan.orders) {
      const key = po.key;
      const order = data.nalozi[key] === undefined ? null : data.nalozi[key];
      const snaps = data.hist.filter(s => s && String(s.broj || '') === key);
      const closedVal = data.closed[key] === undefined ? null : data.closed[key];
      const prezVal = data.prez[key] === undefined ? null : data.prez[key];
      const photoRec = photosByKey && photosByKey.has(key) ? photosByKey.get(key) : null;
      if (alreadyApplied) {
        if (order !== null || snaps.length > 0 || closedVal !== null || prezVal !== null || photoRec !== null) return { ok: false, key, reason: 'not_applied' };
        continue;
      }
      if (sha256Hex(json(order)) !== po.orderDigest) return { ok: false, key, reason: 'order_changed' };
      if (sha256Hex(json(snaps)) !== po.historyDigest) return { ok: false, key, reason: 'history_changed' };
      if (sha256Hex(json(closedVal)) !== po.closedDigest) return { ok: false, key, reason: 'closed_changed' };
      if (sha256Hex(json(prezVal)) !== po.prezDigest) return { ok: false, key, reason: 'prez_changed' };
      if (sha256Hex(json(photoRec)) !== po.photoDigest) return { ok: false, key, reason: 'photos_changed' };
    }
    return { ok: true };
  }
  async function verifyPlanCurrent(plan) {
    const data = loadData();
    const photos = new Map();
    for (const po of plan.orders) photos.set(po.key, await EkspertizaDB.readPhotoRecord('nalog:' + po.key));
    return currentPlanDigestMatches(plan, data, photos, false);
  }

  /* ---------- archive entry streaming ---------- */
  function buildPhotoEntryParts(key, photoRec) {
    const photos = Array.isArray(photoRec.photos) ? photoRec.photos : [];
    const groups = []; let cur = [], bytes = 0;
    for (const p of photos) {
      const pb = byteLen(p) + 2;
      if (pb > MAX_ENTRY) throw new Error('Fotografija prelazi maksimalnu velicinu za ' + key);
      if (cur.length && bytes + pb > PHOTO_TARGET) { groups.push(cur); cur = []; bytes = 0; }
      cur.push(p); bytes += pb;
    }
    if (cur.length || !groups.length) groups.push(cur);
    return groups.map((g, i) => {
      const o = { format: 'ekspertiza-photo-entry', schema: 1, key: 'nalog:' + key };
      if (Object.prototype.hasOwnProperty.call(photoRec, 'updated')) o.updated = photoRec.updated;
      if (groups.length > 1) { o.part = i + 1; o.parts = groups.length; }
      o.photos = g;
      return o;
    });
  }

  async function createAnnualArchive(plan, hooks) {
    const data = loadData();
    const photos = new Map();
    for (const po of plan.orders) photos.set(po.key, await EkspertizaDB.readPhotoRecord('nalog:' + po.key));
    const check = currentPlanDigestMatches(plan, data, photos, false);
    if (!check.ok) throw new Error('Podaci su izmenjeni u medjuvremenu (planHash); pokrenite arhiviranje ponovo.');
    const createdAt = new Date().toISOString();
    const begin = await postJson('/api/archive/begin', {
      scope: 'annual-archive', kind: 'annual-archive', category: 'annual-archive', year: plan.year,
      planHash: plan.planHash, photosIncluded: true, createdAt, appVersion: '5.4.1'
    });
    const opId = begin.operationId; activeOperationId = opId;
    emit({ type: 'begin', operationId: opId, year: plan.year });
    try {
      async function putEntry(p, type, obj) {
        const r = await api('/api/archive/entry?operationId=' + encodeURIComponent(opId) + '&path=' + encodeURIComponent(p) + '&type=' + encodeURIComponent(type), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof obj === 'string' ? obj : json(obj)
        });
        emit({ type: 'entry', operationId: opId, path: p, bytes: r.size || 0 });
        return r;
      }
      async function putMeta(name, obj) { return await postJson('/api/archive/meta?operationId=' + encodeURIComponent(opId) + '&name=' + encodeURIComponent(name), obj); }
      await putEntry('payload/format.json', 'format', {
        format: 'ekspertiza-payload', schema: 1, scope: 'annual-archive', createdAt, year: plan.year,
        source: { snapshotFormat: 'ekspertiza-backup', snapshotVersion: 5, photosIncluded: true }
      });
      let photoSeq = 0, orderSeq = 0;
      const summaries = [];
      const orderShards = [];
      let shardBundles = [], shardBytes = 0;
      let totalHistory = 0, totalPhotos = 0, totalPhotoRecords = 0;
      async function uploadPhotoEntry(photoKey, photoRec) {
        const parts = buildPhotoEntryParts(photoKey, photoRec);
        const paths = [];
        for (const part of parts) {
          const body = json(part);
          if (byteLen(body) > MAX_ENTRY) throw new Error('Photo entry prelazi maksimalnu velicinu za ' + photoKey);
          const p = 'payload/photos/' + String(++photoSeq).padStart(4, '0') + '.json';
          await putEntry(p, 'photo-entry', body);
          paths.push(p);
        }
        return paths;
      }
      async function flushShard() {
        if (!shardBundles.length) return;
        const shard = { format: 'ekspertiza-order-shard', schema: 1, orders: shardBundles };
        const body = json(shard);
        if (byteLen(body) > MAX_ENTRY) throw new Error('Order shard prelazi maksimalnu velicinu.');
        const sp = 'payload/orders/' + String(++orderSeq).padStart(4, '0') + '.json';
        await putEntry(sp, 'order-shard', body);
        orderShards.push({ path: sp, orders: shardBundles.length });
        for (const b of shardBundles) {
          const sum = summaries.find(s => s._key === b.key);
          if (sum) { sum.shard = sp; delete sum._key; }
        }
        shardBundles = []; shardBytes = 0;
      }
      for (const po of plan.orders) {
        const key = po.key;
        const order = data.nalozi[key] === undefined ? null : data.nalozi[key];
        const snaps = data.hist.filter(s => s && String(s.broj || '') === key);
        const closedVal = data.closed[key] === undefined ? null : data.closed[key];
        const prezVal = data.prez[key] === undefined ? null : data.prez[key];
        const photoRec = photos.get(key) || null;
        const photosArr = photoRec && Array.isArray(photoRec.photos) ? photoRec.photos : [];
        let bundle = { key, order, history: snaps, closed: closedVal, prez: prezVal, photos: photoRec, photoEntries: [] };
        let bundleBytes = byteLen(bundle);
        if (photoRec && bundleBytes > SHARD_TARGET) {
          const paths = await uploadPhotoEntry(key, photoRec);
          bundle = { key, order, history: snaps, closed: closedVal, prez: prezVal, photos: null, photoEntries: paths };
          bundleBytes = byteLen(bundle);
        }
        if (bundleBytes > MAX_ENTRY) throw new Error('Order bundle prelazi maksimalnu velicinu za ' + key);
        if (shardBundles.length && (shardBundles.length >= MAX_ORDERS_PER_SHARD || shardBytes + bundleBytes > SHARD_TARGET)) await flushShard();
        shardBundles.push(bundle); shardBytes += bundleBytes;
        const latest = snaps.length ? snaps[snaps.length - 1] : null;
        const nf = (order && order.f) || {};
        const lf = (latest && latest.f) || {};
        const prijem = parsePrijemIso({ f_d_prijem: nf.f_d_prijem || lf.f_d_prijem || '' });
        const docs = {};
        for (const s of snaps) { if (!s || !s.doc) continue; const p = docs[s.doc]; if (!p || String(s.vreme || '') > String(p.vreme || '')) docs[s.doc] = s; }
        const docsDoneCount = FINISH.filter(d => docs[d] && !docs[d].ponisteno && docDone(docs[d])).length;
        summaries.push({
          _key: key, key, year: plan.year, orderYear: po.orderYear, status: 'done', closed: closedVal === true ? true : false,
          prijem, korisnik: nf.f_korisnik || lf.f_korisnik || '', model: nf.f_model || lf.f_model || '', serijski: nf.f_serijski || lf.f_serijski || '',
          documents: docsDoneCount, historySnapshots: snaps.length, photos: photosArr.length,
          shard: '', photoEntries: bundle.photoEntries || []
        });
        totalHistory += snaps.length; totalPhotos += photosArr.length;
        if (photoRec !== null) totalPhotoRecords++;
      }
      await flushShard();
      for (const s of summaries) { if (s._key) delete s._key; }
      await putMeta('orders', summaries);
      await putMeta('order-shards', orderShards);
      await putMeta('counts', { orders: plan.orders.length, historySnapshots: totalHistory, kvEntries: 0, photoRecords: totalPhotoRecords, photos: totalPhotos });
      emit({ type: 'finishing', operationId: opId, year: plan.year });
      const fin = await postJson('/api/archive/finish', { operationId: opId });
      activeOperationId = '';
      emit({ type: 'created', operationId: opId, year: plan.year, fileName: fin.fileName });
      return { receipt: fin, counts: { orders: plan.orders.length, historySnapshots: totalHistory, photos: totalPhotos, photoRecords: totalPhotoRecords } };
    } catch (e) {
      if (activeOperationId) { try { await postJson('/api/archive/cancel', { operationId: activeOperationId }); } catch (ignore) {} }
      activeOperationId = '';
      throw e;
    }
  }

  /* ---------- phase 2: atomic IDB deletion + index update ---------- */
  function idbReq(req) { return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error || new Error('IndexedDB zahtev nije uspeo.')); }); }
  async function deleteArchivedInIdb(plan, receipt, alreadyApplied) {
    const d = await new Promise((res, rej) => { const r = indexedDB.open('ekspertiza-v5', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error || new Error('Baza nije dostupna.')); });
    let tx;
    try {
      tx = d.transaction(['podaci', 'fotografije'], 'readwrite');
      const kv = tx.objectStore('podaci'), ph = tx.objectStore('fotografije');
      const nalozi = (await idbReq(kv.get('nalozi')))?.value;
      const hist = (await idbReq(kv.get('istorija_ekspertiza')))?.value;
      const closed = (await idbReq(kv.get('nalozi_zatvoreni')))?.value;
      const prez = (await idbReq(kv.get('preuzimanje')))?.value;
      const idxRec = (await idbReq(kv.get(K_INDEX)))?.value;
      const journalRec = (await idbReq(kv.get(K_JOURNAL)))?.value;
      const naloziObj = dict(nalozi), histArr = Array.isArray(hist) ? hist : [], closedObj = dict(closed), prezObj = dict(prez);
      const photosByKey = new Map();
      for (const po of plan.orders) photosByKey.set(po.key, (await idbReq(ph.get('nalog:' + po.key))) || null);
      const idx = idxRec && typeof idxRec === 'object' ? idxRec : { schema: 1, archives: [], restoredKeys: [] };
      if (!Array.isArray(idx.archives)) idx.archives = [];
      if (!Array.isArray(idx.restoredKeys)) idx.restoredKeys = [];
      const existingArchive = idx.archives.find(a => a && (a.archiveId === receipt.archiveId || a.archiveId === receipt.fileId || (a.planHash === plan.planHash && Number(a.year) === Number(plan.year))));
      const already = !!alreadyApplied || (existingArchive && plan.orders.every(po => !naloziObj[po.key] && !histArr.some(s => s && String(s.broj || '') === po.key) && !closedObj[po.key] && !prezObj[po.key] && !photosByKey.get(po.key)));
      const check = currentPlanDigestMatches(plan, { nalozi: naloziObj, hist: histArr, closed: closedObj, prez: prezObj }, photosByKey, already);
      if (!check.ok) { const err = new Error('Podaci su izmenjeni u medjuvremenu (planHash mismatch: ' + check.key + '/' + check.reason + '); nista nije obrisano.'); err.code = 'plan_changed'; throw err; }
      if (!already) {
        const archivedKeys = plan.orders.map(o => o.key);
        const keySet = new Set(archivedKeys);
        for (const k of archivedKeys) delete naloziObj[k];
        const newHist = histArr.filter(s => !(s && keySet.has(String(s.broj || ''))));
        for (const k of archivedKeys) { delete closedObj[k]; delete prezObj[k]; }
        kv.put({ key: 'nalozi', value: naloziObj });
        kv.put({ key: 'istorija_ekspertiza', value: newHist });
        kv.put({ key: 'nalozi_zatvoreni', value: closedObj });
        kv.put({ key: 'preuzimanje', value: prezObj });
        for (const k of archivedKeys) ph.delete('nalog:' + k);
      }
      const rec = {
        archiveId: receipt.archiveId || receipt.fileId, fileId: receipt.fileId || receipt.archiveId,
        fileName: receipt.fileName, relativePath: receipt.relativePath || ('Archives/' + plan.year + '/' + receipt.fileName),
        year: plan.year, part: Number(receipt.archivePart || 1), planHash: plan.planHash,
        archiveSha256: receipt.archiveSha256, manifestSha256: receipt.manifestSha256, size: receipt.size,
        createdAt: receipt.createdAt || new Date().toISOString(), counts: receipt.counts || plan.counts,
        retention: receipt.retention || null, status: 'active',
        orderKeys: plan.orders.map(o => o.key), restoredKeys: existingArchive && Array.isArray(existingArchive.restoredKeys) ? existingArchive.restoredKeys : []
      };
      if (existingArchive) { const i = idx.archives.indexOf(existingArchive); idx.archives[i] = Object.assign({}, existingArchive, rec); }
      else idx.archives.push(rec);
      idx.schema = 1;
      kv.put({ key: K_INDEX, value: idx });
      const jOut = Object.assign({}, journalRec || {}, { schema: 1, phase: 'completed', completedAt: new Date().toISOString(), receipt, planHash: plan.planHash, year: plan.year, counts: receipt.counts || plan.counts });
      kv.put({ key: K_JOURNAL, value: jOut });
      await new Promise((res, rej) => { let done = false; tx.oncomplete = () => { if (!done) { done = true; res(); } }; tx.onerror = () => { if (!done) { done = true; rej(tx.error || new Error('Transakcija nije uspela.')); } }; tx.onabort = () => { if (!done) { done = true; rej(tx.error || new Error('Transakcija je prekinuta.')); } }; });
      return { already, record: rec, index: idx };
    } catch (e) {
      try { tx && tx.abort(); } catch (ignore) {}
      throw e;
    } finally { try { d.close(); } catch (e) {} }
  }

  async function finalizeCommitted(plan, receipt, alreadyApplied) {
    const res = await deleteArchivedInIdb(plan, receipt, alreadyApplied);
    try { await EkspertizaDB.reloadKvCache(); } catch (e) { console.error('Prikaz baze nije osvezen posle arhiviranja:', e); throw new Error('Arhiva je napravljena, ali prikaz nije osvezen. Ponovo otvorite aplikaciju. (' + ((e && e.message) || e) + ')'); }
    try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (e) { console.warn('Arhivski journal nije obrisan:', e); }
    try { await EkspertizaDB.flush(); } catch (e) { console.warn('Arhivski flush upozorenje:', e); }
    try { await postJson('/api/archive/rollover-complete', { year: plan.year, archiveId: res.record.archiveId }); } catch (e) { console.warn('Launcher rollover-complete nije potvrdjen:', e); }
    try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
    try { if (EK.ui && EK.ui.archives && EK.ui.archives.refresh) EK.ui.archives.refresh(); } catch (e) {}
    emit({ type: 'completed', year: plan.year, archive: res.record, already: res.already });
    try { if (typeof toast === 'function') toast('Arhiva ' + plan.year + ' je napravljena (' + plan.orders.length + ' naloga, ' + ((receipt.counts && receipt.counts.photos) || 0) + ' fotografija).'); } catch (e) {}
    return { ok: true, year: plan.year, archive: res.record, already: res.already, deletedOrders: plan.orders.length, counts: receipt.counts || plan.counts };
  }

  async function executeRollover(plan, opts) {
    const options = opts || {};
    if (!options.confirmed) throw new Error('Arhiviranje zahteva potvrdu.');
    if (busy) throw new Error('Druga arhivska operacija je vec u toku.');
    if (!launcherActive()) throw new Error('Launcher backup servis nije dostupan; arhiviranje .ekpz formata zahteva pokretanje preko launcher-a.');
    if (!plan || !plan.year || !plan.planHash || !Array.isArray(plan.orders)) throw new Error('Neispravan plan arhiviranja.');
    busy = true; currentPlan = plan;
    const cam = window.EkspertizaCamera;
    try {
      await EkspertizaDB.flush();
      try { cam && cam.suspend && cam.suspend('rollover'); } catch (e) {}
      const verify = await verifyPlanCurrent(plan);
      if (!verify.ok) throw new Error('Podaci su izmenjeni u medjuvremenu; pokrenite arhiviranje ponovo.');
      const journal = {
        schema: 1, phase: 'planned', year: plan.year, planHash: plan.planHash, confirmed: true,
        createdAt: new Date().toISOString(), orders: plan.orders, counts: plan.counts,
        leftActive: plan.leftActive, rawBytesEstimate: plan.rawBytesEstimate
      };
      await EkspertizaDB.setLocals([{ key: K_JOURNAL, value: journal }]);
      await EkspertizaDB.flush();
      let created;
      try { created = await createAnnualArchive(plan, options); }
      catch (e) {
        try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (ignore) {}
        throw e;
      }
      const receipt = Object.assign({}, created.receipt, { counts: created.receipt.counts || created.counts });
      const committed = Object.assign({}, journal, { phase: 'archive_committed', receipt, receiptAt: new Date().toISOString() });
      await EkspertizaDB.setLocals([{ key: K_JOURNAL, value: committed }]);
      await EkspertizaDB.flush();
      const result = await finalizeCommitted(plan, receipt, false);
      return result;
    } catch (e) {
      try { if (typeof toast === 'function' && e && e.code === 'plan_changed') {} } catch (ignore) {}
      throw e;
    } finally {
      busy = false; currentPlan = null; activeOperationId = '';
      try { cam && cam.resume && cam.resume(); } catch (e) {}
    }
  }

  /* ---------- journal recovery on app init ---------- */
  async function recoverJournal() {
    const j = EkspertizaDB.getLocal(K_JOURNAL, null);
    if (!j || typeof j !== 'object') return { recovered: false };
    if (j.phase === 'completed') { try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (e) {} return { recovered: true, phase: 'completed' }; }
    if (j.phase === 'planned' || j.phase === 'archive_committed') {
      const plan = { year: j.year, planHash: j.planHash, orders: j.orders || [], counts: j.counts || {}, leftActive: j.leftActive || {} };
      if (!launcherActive()) return { recovered: false, needsLauncher: true, year: j.year };
      try {
        const st = await api('/api/archive/rollover-status?year=' + encodeURIComponent(j.year) + '&planHash=' + encodeURIComponent(j.planHash));
        if (st && st.valid && st.archive) {
          const receipt = j.receipt || st.archive;
          if (j.phase === 'planned') {
            await EkspertizaDB.setLocals([{ key: K_JOURNAL, value: Object.assign({}, j, { phase: 'archive_committed', receipt }) }]);
            await EkspertizaDB.flush();
          }
          const result = await finalizeCommitted(plan, receipt, false);
          return { recovered: true, result };
        }
      } catch (e) {}
      if (j.phase === 'planned') { try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (e) {} return { recovered: true, phase: 'planned_abandoned' }; }
      return { recovered: false, needsAttention: true, year: j.year };
    }
    return { recovered: false };
  }

  /* ---------- UI-driven preview/confirm/decline ---------- */
  async function buildPreview(opts) {
    const res = await buildPlans(opts || {});
    pendingPreview = res.plans.length ? res : null;
    return res;
  }
  function getPendingPreview() { return pendingPreview; }
  async function markFirstConfirmed(plans) {
    const idx = loadIndex();
    idx.firstRolloverConfirmed = true;
    idx.lastPreviewedYear = Math.max(0, ...plans.map(p => +p.year || 0));
    delete idx.declinedYear;
    await EkspertizaDB.setLocals([{ key: K_INDEX, value: idx }]);
    await EkspertizaDB.flush();
    try { await EkspertizaDB.reloadKvCache(); } catch (e) {}
  }
  async function confirmPreview() {
    const pending = pendingPreview;
    if (!pending || !pending.plans.length) return { ok: false, empty: true };
    if (busy) throw new Error('Arhivska operacija je vec u toku.');
    await markFirstConfirmed(pending.plans);
    pendingPreview = null;
    const results = [];
    for (const plan of pending.plans) results.push(await executeRollover(plan, { confirmed: true, auto: false }));
    return { ok: true, results };
  }
  async function declinePreview() {
    const pending = pendingPreview;
    if (!pending || !pending.plans.length) return { ok: false, empty: true };
    const idx = loadIndex();
    idx.lastPreviewedYear = Math.max(0, ...pending.plans.map(p => +p.year || 0));
    idx.declinedYear = idx.lastPreviewedYear;
    await EkspertizaDB.setLocals([{ key: K_INDEX, value: idx }]);
    await EkspertizaDB.flush();
    try { await EkspertizaDB.reloadKvCache(); } catch (e) {}
    for (const p of pending.plans) {
      try { if (launcherActive()) await postJson('/api/archive/rollover-declined', { year: p.year, planHash: p.planHash }); } catch (e) {}
    }
    pendingPreview = null;
    try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
    return { ok: true, declined: true };
  }
  async function archiveYear(year, opts) {
    const options = opts || {};
    const res = await buildPlans({ year: year != null && year !== '' ? +year : null, includeRestored: !!options.includeRestored });
    if (!res.plans.length) return { ok: true, empty: true, plans: [] };
    if (!options.confirmed) throw new Error('Arhiviranje zahteva potvrdu.');
    await markFirstConfirmed(res.plans);
    pendingPreview = null;
    const results = [];
    for (const plan of res.plans) results.push(await executeRollover(plan, { confirmed: true, auto: !!options.auto }));
    return { ok: true, results };
  }

  /* ---------- auto rollover on app ready (D-18) ---------- */
  async function initRollover() {
    try {
      const rec = await recoverJournal();
      if (rec && rec.needsAttention && typeof toast === 'function') toast('Arhiviranje za ' + rec.year + ' zahteva oporavak (arhiva nedostaje ili nije validna); podaci nisu obrisani.');
      if (busy) return { busy: true };
      if (!launcherActive()) return { skipped: 'launcher_unavailable' };
      const idx = loadIndex();
      const res = await buildPlans({});
      if (!res.plans.length) { pendingPreview = null; try { if (EK.ui && EK.ui.archives && EK.ui.archives.refresh) EK.ui.archives.refresh(); } catch (e) {} return { ok: true, empty: true }; }
      if (!idx.firstRolloverConfirmed) {
        pendingPreview = res;
        if (EK.ui && EK.ui.archives && EK.ui.archives.showPreview) EK.ui.archives.showPreview(res, { first: true });
        return { ok: true, preview: true, plans: res.plans };
      }
      // later rollovers: automatic at first app-ready in new year without blocking modal
      const results = [];
      for (const plan of res.plans) {
        try { results.push(await executeRollover(plan, { confirmed: true, auto: true })); }
        catch (e) {
          try { if (typeof toast === 'function') toast('Automatsko arhiviranje ' + plan.year + ' nije uspelo: ' + e.message); } catch (ignore) {}
          try { if (launcherActive()) await postJson('/api/archive/rollover-failed', { year: plan.year, planHash: plan.planHash, message: String(e && e.message || e) }); } catch (ignore) {}
          break;
        }
      }
      try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
      try { if (EK.ui && EK.ui.archives && EK.ui.archives.refresh) EK.ui.archives.refresh(); } catch (e) {}
      return { ok: true, auto: true, results };
    } catch (e) {
      try { console.warn('Rollover init failed:', e); } catch (ignore) {}
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  async function addRestoredKey(key, archiveId) {
    const idx = loadIndex();
    const k = String(key);
    if (!idx.restoredKeys.includes(k)) idx.restoredKeys.push(k);
    for (const a of idx.archives) {
      if (archiveId && a.archiveId !== archiveId && a.fileId !== archiveId) continue;
      if (archiveId && (a.archiveId === archiveId || a.fileId === archiveId)) { if (!Array.isArray(a.restoredKeys)) a.restoredKeys = []; if (!a.restoredKeys.includes(k)) a.restoredKeys.push(k); }
    }
    await EkspertizaDB.setLocals([{ key: K_INDEX, value: idx }]);
    await EkspertizaDB.flush();
    try { await EkspertizaDB.reloadKvCache(); } catch (e) {}
    return idx;
  }
  function getRestoredKeys() { return Array.from(restoredSetFrom(loadIndex())); }
  function getArchiveIndex() { return loadIndex(); }

  EK.storage = EK.storage || {};
  EK.storage.annual = {
    K_INDEX, K_JOURNAL, orderYearInfo, parsePrijemYear, parseBrojYear, parsePrijemIso, sha256Hex,
    buildPlans, buildPreview, getPendingPreview, confirmPreview, declinePreview, executeRollover,
    archiveYear, initRollover, recoverJournal, cancelActive, onEvent,
    addRestoredKey, getRestoredKeys, getArchiveIndex, launcherActive,
    isBusy: () => busy, getActiveOperationId: () => activeOperationId,
  };
})();
