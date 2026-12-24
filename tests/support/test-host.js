/* Phase 0 test-only IndexedDB helpers. Mirrors the current production schema
   (read-only with respect to production code: it does not load or modify js/storage.js).
   Included by tests/support/blank.html and tests/bench/benchmark.html. */
window.TestHost = (() => {
  const DB_NAME = 'ekspertiza-v5', VERSION = 1;
  const STORES = { kv: 'podaci', photos: 'fotografije', backups: 'rezervne_kopije' };
  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORES.kv)) d.createObjectStore(STORES.kv, { keyPath: 'key' });
        if (!d.objectStoreNames.contains(STORES.photos)) d.createObjectStore(STORES.photos, { keyPath: 'key' });
        if (!d.objectStoreNames.contains(STORES.backups)) d.createObjectStore(STORES.backups, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('open failed'));
    });
  }
  const txDone = (tx) => new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('tx error'));
    tx.onabort = () => reject(tx.error || new Error('tx abort'));
  });
  async function seed(snapshot) {
    if (!snapshot || snapshot.format !== 'ekspertiza-backup' || !Array.isArray(snapshot.kv)) throw new Error('Invalid snapshot');
    const d = await open();
    const tx = d.transaction([STORES.kv, STORES.photos, STORES.backups], 'readwrite');
    tx.objectStore(STORES.kv).clear();
    tx.objectStore(STORES.photos).clear();
    tx.objectStore(STORES.backups).clear();
    for (const x of snapshot.kv) tx.objectStore(STORES.kv).put({ key: x.key, value: x.value });
    for (const p of (snapshot.photos || [])) tx.objectStore(STORES.photos).put(p);
    await txDone(tx);
    d.close();
    return { keys: snapshot.kv.length, photos: (snapshot.photos || []).length };
  }
  async function readAll() {
    const d = await open();
    const read = (name) => new Promise((resolve, reject) => {
      const tx = d.transaction(name, 'readonly'), r = tx.objectStore(name).getAll();
      r.onsuccess = () => resolve(r.result || []); r.onerror = () => reject(r.error);
    });
    const [kv, photos, backups] = await Promise.all([read(STORES.kv), read(STORES.photos), read(STORES.backups)]);
    d.close();
    const map = {};
    for (const x of kv) map[x.key] = x.value;
    return { kv: map, photos, backups };
  }
  async function clear() {
    const d = await open();
    const tx = d.transaction([STORES.kv, STORES.photos, STORES.backups], 'readwrite');
    tx.objectStore(STORES.kv).clear(); tx.objectStore(STORES.photos).clear(); tx.objectStore(STORES.backups).clear();
    await txDone(tx);
    d.close();
    try { localStorage.clear(); sessionStorage.clear(); } catch {}
    return true;
  }
  return { seed, readAll, clear, open, STORES, DB_NAME, VERSION };
})();
