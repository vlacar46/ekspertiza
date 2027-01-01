import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp, sleep } from '../support/harness.mjs';

const app = useSharedApp('small');

const RAW_PHOTOS = `window.__rawPhotos = key => new Promise((res, rej) => {
  const r = indexedDB.open('ekspertiza-v5');
  r.onsuccess = () => {
    const d = r.result, tx = d.transaction('fotografije', 'readonly'), g = tx.objectStore('fotografije').get(key);
    g.onsuccess = () => { const v = g.result ? g.result.photos : null; d.close(); res(v); };
    g.onerror = () => { d.close(); rej(g.error); };
  };
  r.onerror = () => rej(r.error);
});`;

const MAKE_PNG = `(async () => {
  const c = document.createElement('canvas'); c.width = 2; c.height = 2;
  const x = c.getContext('2d'); x.fillStyle = '#0f0'; x.fillRect(0, 0, 2, 2);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  return new File([blob], 'tiny.png', { type: 'image/png' });
})()`;

test('S-01 photo policy: manual limit 25 MB rejects oversized files early, keeps originals, reports quota failures safely', async () => {
  const page = app.page;
  await page.evaluate(RAW_PHOTOS);
  await page.evaluate(`openOrder('12-26', 'REVERS'); true`);
  await page.waitFor(`VIEW === 'form' && PHOTO_KEY === 'nalog:12-26' && PHOTOS.length === 2`, { timeout: 8000 });
  const before = await page.evaluate(`(async () => ({
    max: EK.documents.photos.MAX_MANUAL_BYTES,
    photos: PHOTOS.map(p => ({ ...p })),
    raw: await __rawPhotos('nalog:12-26')
  }))()`);
  assert.equal(before.max, 25 * 1024 * 1024);
  assert.equal(before.raw.length, 2);

  // Small valid image is accepted with original bytes preserved, existing photos untouched.
  const small = await page.evaluate(`(async () => {
    const file = await ${MAKE_PNG};
    const beforeLen = PHOTOS.length;
    await addPhotos([file]);
    await new Promise(r => setTimeout(r, 80));
    const raw = await __rawPhotos('nalog:12-26');
    return { beforeLen, len: PHOTOS.length, rawLen: raw.length, added: PHOTOS[PHOTOS.length - 1], rawFirstTwo: raw.slice(0, 2) };
  })()`);
  assert.equal(small.len, small.beforeLen + 1);
  assert.equal(small.rawLen, 3);
  assert.equal(small.added.original, true);
  assert.equal(small.added.source, 'manual');
  assert.equal(small.added.w, 2);
  assert.equal(small.added.h, 2);
  assert.match(small.added.d, /^data:image\/png;base64,/);
  assert.deepEqual(small.rawFirstTwo, before.raw, 'existing photos must remain byte-for-byte unchanged');
  assert.deepEqual(small.rawFirstTwo, before.photos.slice(0, 2).map(p => ({ ...p })));

  // Oversized file is rejected before FileReader decoding; non-image is rejected too.
  const rejected = await page.evaluate(`(async () => {
    let reads = 0;
    const orig = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (...args) { reads++; return orig.apply(this, args); };
    const big = new File([new Uint8Array(4)], 'huge.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 25 * 1024 * 1024 + 1 });
    const notImg = new File([new Uint8Array(4)], 'notes.txt', { type: 'text/plain' });
    const beforeLen = PHOTOS.length;
    await addPhotos([big, notImg]);
    await new Promise(r => setTimeout(r, 50));
    FileReader.prototype.readAsDataURL = orig;
    return { reads, beforeLen, len: PHOTOS.length, rawLen: (await __rawPhotos('nalog:12-26')).length, toast: document.getElementById('toast').textContent };
  })()`);
  assert.equal(rejected.reads, 0, 'oversized/invalid files must be rejected before reading/decoding');
  assert.equal(rejected.len, rejected.beforeLen);
  assert.equal(rejected.rawLen, 3);
  assert.match(rejected.toast, /Nisu dodate fotografije/);
  assert.match(rejected.toast, /huge\.png/);
  assert.match(rejected.toast, /maks\. 25,0 MB/);
  assert.match(rejected.toast, /notes\.txt/);

  // Quota failure during photo save shows an error toast and does not change current photos; retry succeeds.
  const quota = await page.evaluate(`(async () => {
    const file = await ${MAKE_PNG};
    const beforeLen = PHOTOS.length;
    const realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (val, ...rest) {
      if (val && val.key === 'nalog:12-26' && Array.isArray(val.photos)) {
        throw new DOMException('Simulated photo quota failure', 'QuotaExceededError');
      }
      return realPut.call(this, val, ...rest);
    };
    await addPhotos([file]);
    await new Promise(r => setTimeout(r, 80));
    IDBObjectStore.prototype.put = realPut;
    const failed = { len: PHOTOS.length, rawLen: (await __rawPhotos('nalog:12-26')).length, toast: document.getElementById('toast').textContent };
    await addPhotos([file]);
    await new Promise(r => setTimeout(r, 80));
    const retried = { len: PHOTOS.length, rawLen: (await __rawPhotos('nalog:12-26')).length };
    return { beforeLen, failed, retried };
  })()`);
  assert.equal(quota.failed.len, quota.beforeLen, 'PHOTOS must keep previous committed list on failure');
  assert.equal(quota.failed.rawLen, 3);
  assert.match(quota.failed.toast, /Fotografije nisu trajno sačuvane/);
  assert.match(quota.failed.toast, /prostora/);
  assert.equal(quota.retried.len, quota.beforeLen + 1);
  assert.equal(quota.retried.rawLen, 4);

  // Existing fixture originals are still intact after all operations.
  const after = await page.evaluate(`(async () => PHOTOS.slice(0, 2))()`);
  assert.deepEqual(after, before.photos.slice(0, 2).map(p => ({ ...p })));
});
