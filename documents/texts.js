'use strict';
/* Documents: immutable base document texts plus the mutable active working copy.
   All runtime settings/limits are applied ONLY to DOCUMENT_TEXTS_ACTIVE.
   DOKUMENT_TEKSTOVI (data/dokument_tekstovi.js) remains the untouched source. */
const DOCUMENT_TEXTS_BASE = (() => {
  const c = JSON.parse(JSON.stringify(DOKUMENT_TEKSTOVI));
  const freeze = o => {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) {
      Object.freeze(o);
      Object.values(o).forEach(freeze);
    }
    return o;
  };
  return freeze(c);
})();
const DOCUMENT_TEXTS_ACTIVE = JSON.parse(JSON.stringify(DOCUMENT_TEXTS_BASE));
function T() { return DOCUMENT_TEXTS_ACTIVE; }
function P() { return T().parametri; }

EK.documents = EK.documents || {};
EK.documents.texts = { base: DOCUMENT_TEXTS_BASE, active: () => DOCUMENT_TEXTS_ACTIVE, T, P };
