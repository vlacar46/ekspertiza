import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from '../support/harness.mjs';

const app = useSharedApp('small');

const KEY_HELPER = `window.__key = (key, opts = {}) => {
  const target = opts.target || document.activeElement || document.body;
  const ev = new KeyboardEvent('keydown', Object.assign({ key, bubbles: true, cancelable: true }, opts));
  target.dispatchEvent(ev);
  return ev.defaultPrevented;
};`;

test('L-04 Alt+N / Ctrl+Alt+N leave-save path persists current nalog before opening a new one', async () => {
  const page = app.page;
  await page.evaluate(KEY_HELPER);
  assert.equal(await page.evaluate(`__key('n', { altKey: true, target: document.body })`), true);
  await page.waitFor(`VIEW === 'form' && DOC === 'NALOG' && document.getElementById('f_id_br').value !== ''`);
  const oldId = await page.evaluate(`document.getElementById('f_id_br').value`);
  await page.evaluate(`(() => {
    __T.set('f_korisnik', 'LEAVE SAVE KUPAC', 'input');
    __T.set('f_model', 'VARTA LEAVE 60', 'input');
    __T.set('f_d_prijem', '23.12.2026.', 'input');
    return true;
  })()`);

  assert.equal(await page.evaluate(`__key('n', { ctrlKey: true, altKey: true, target: document.body })`), true);
  await page.waitFor(`document.getElementById('dLeave').open`);
  const leaveText = await page.evaluate(`document.getElementById('leaveMsg').textContent`);
  assert.ok(leaveText.includes(oldId), leaveText);
  assert.match(leaveText, /nije sacuvan|nije sačuvan/);
  await page.evaluate(`document.getElementById('leaveSave').click(); true`);
  await page.waitFor(`!document.getElementById('dLeave').open && VIEW === 'form' && DOC === 'NALOG' && document.getElementById('f_id_br').value !== ${JSON.stringify(oldId)}`, { timeout: 8000 });
  const newId = await page.evaluate(`document.getElementById('f_id_br').value`);
  assert.notEqual(newId, oldId);
  assert.equal(await page.evaluate(`document.getElementById('f_korisnik').value`), '');
  const saved = await page.evaluate(`(async () => ({
    cached: Nal.get(${JSON.stringify(oldId)})?.f?.f_korisnik || '',
    model: Nal.get(${JSON.stringify(oldId)})?.f?.f_model || '',
    raw: ((await new Promise((res, rej) => {
      const r = indexedDB.open('ekspertiza-v5');
      r.onsuccess = () => {
        const d = r.result, tx = d.transaction('podaci', 'readonly'), g = tx.objectStore('podaci').get('nalozi');
        g.onsuccess = () => { const v = g.result ? g.result.value : {}; d.close(); res(v); };
        g.onerror = () => { d.close(); rej(g.error); };
      };
      r.onerror = () => rej(r.error);
    }))[${JSON.stringify(oldId)}] || {}).f?.f_korisnik || ''
  }))()`);
  assert.equal(saved.cached, 'LEAVE SAVE KUPAC');
  assert.equal(saved.model, 'VARTA LEAVE 60');
  assert.equal(saved.raw, 'LEAVE SAVE KUPAC');
  assert.deepEqual(page.exceptions, []);
});
