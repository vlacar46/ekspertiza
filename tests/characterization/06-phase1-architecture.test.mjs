import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from '../support/harness.mjs';

const app = useSharedApp('small');

test('Phase 1: base document texts stay immutable while active settings/limits change', async () => {
  const r = await app.page.evaluate(`(() => {
    const sourceBefore = JSON.stringify(DOKUMENT_TEKSTOVI);
    const baseBefore = JSON.stringify(DOCUMENT_TEXTS_BASE);
    const activeBefore = JSON.stringify(DOCUMENT_TEXTS_ACTIVE);
    const saved = LS.get('ekspertiza_podesavanja_servisa', {});
    LS.set('ekspertiza_podesavanja_servisa', { ...saved, oprema: 'CUSTOM TESTER', vansud: 'CUSTOM PRAVNO', reversRok: '15', granice: { ...(saved.granice || {}), minNapon: 9.9 } });
    loadSettings();
    return {
      frozen: Object.isFrozen(DOCUMENT_TEXTS_BASE) && Object.isFrozen(DOCUMENT_TEXTS_BASE.revers) && Object.isFrozen(DOCUMENT_TEXTS_BASE.parametri),
      sourceUnchanged: sourceBefore === JSON.stringify(DOKUMENT_TEKSTOVI),
      baseUnchanged: baseBefore === JSON.stringify(DOCUMENT_TEXTS_BASE),
      baseEqualsSource: JSON.stringify(DOKUMENT_TEKSTOVI) === JSON.stringify(DOCUMENT_TEXTS_BASE),
      activeChanged: activeBefore !== JSON.stringify(DOCUMENT_TEXTS_ACTIVE),
      activeOprema: DOCUMENT_TEXTS_ACTIVE.testOpterecenja.uredjaj,
      baseOprema: DOCUMENT_TEXTS_BASE.testOpterecenja.uredjaj,
      activeRok: DOCUMENT_TEXTS_ACTIVE.revers.rokDana,
      baseRok: DOCUMENT_TEXTS_BASE.revers.rokDana,
      activeLimit: DOCUMENT_TEXTS_ACTIVE.parametri.minNaponTesta,
      baseLimit: DOCUMENT_TEXTS_BASE.parametri.minNaponTesta,
    };
  })()`);
  assert.equal(r.frozen, true);
  assert.equal(r.sourceUnchanged, true);
  assert.equal(r.baseUnchanged, true);
  assert.equal(r.baseEqualsSource, true);
  assert.equal(r.activeChanged, true);
  assert.match(r.activeOprema, /^CUSTOM TESTER/);
  assert.match(r.baseOprema, /^GAUS HIGH RATE/);
  assert.equal(r.activeRok, 15);
  assert.equal(r.baseRok, 8);
  assert.equal(r.activeLimit, 9.9);
  assert.equal(r.baseLimit, 9.5);
});

test('Phase 1: cancelling settings reverts live theme/look/fx preview and localStorage hints', async () => {
  const r = await app.page.evaluate(`(async () => {
    const saved = { ...LS.get('ekspertiza_podesavanja_servisa', {}), tema: 'light', akcent: 'plava', izgled: 'modern', efekti: false };
    LS.set('ekspertiza_podesavanja_servisa', saved);
    loadSettings();
    const savedBefore = JSON.stringify(LS.get('ekspertiza_podesavanja_servisa'));
    document.getElementById('bSet').click();
    document.querySelector('#themeGrid [data-pick="dark"]').click();
    document.querySelector('#lookGrid [data-look-pick="linear"]').click();
    const fx = document.getElementById('s_fx');
    fx.checked = true; fx.dispatchEvent(new Event('change', { bubbles: true }));
    const during = { theme: document.body.dataset.theme, look: document.body.dataset.look, fx: document.body.dataset.fx };
    document.getElementById('dSet').close();
    await new Promise((resolve) => setTimeout(resolve, 30));
    return {
      during,
      after: {
        theme: document.body.dataset.theme, look: document.body.dataset.look, fx: document.body.dataset.fx,
        temaHint: localStorage.getItem('tema_hint'), izgledHint: localStorage.getItem('izgled_hint'), efektiHint: localStorage.getItem('efekti_hint'),
        sTema: document.getElementById('s_tema').value, sIzgled: document.getElementById('s_izgled').value, sFx: fx.checked,
        savedUnchanged: savedBefore === JSON.stringify(LS.get('ekspertiza_podesavanja_servisa')),
      },
    };
  })()`);
  assert.deepEqual(r.during, { theme: 'dark', look: 'linear', fx: 'on' });
  assert.deepEqual(r.after, {
    theme: 'light', look: 'modern', fx: 'off',
    temaHint: 'light', izgledHint: 'modern', efektiHint: 'off',
    sTema: 'light', sIzgled: 'modern', sFx: false, savedUnchanged: true,
  });
});
