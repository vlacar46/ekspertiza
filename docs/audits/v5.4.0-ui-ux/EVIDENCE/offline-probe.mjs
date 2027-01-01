// Audit-only offline/resource-origin probe; no production changes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../../tests/support/server.mjs';
import { BrowserSession } from '../../../../tests/support/browser.mjs';
import { openApp } from '../../../../tests/support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const s = await startServer({ port: 0, quiet: true });
const b = await new BrowserSession({}).launch();
const p = b.page;
try {
  await openApp(b, s, { dataset: 'small' });
  const r = await p.evaluate(`(async () => {
    const res = performance.getEntriesByType('resource').map(e => e.name);
    const sw = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 8000))]).catch(() => null);
    const cacheNames = await caches.keys().catch(() => []);
    const cacheHas = {};
    for (const c of cacheNames) {
      const cc = await caches.open(c);
      cacheHas[c] = (await cc.keys()).map(x => new URL(x.url).pathname).filter(x => x.includes('vendor'));
    }
    return {
      origin: location.origin,
      external: res.filter(u => { try { return new URL(u).origin !== location.origin; } catch { return true; } }),
      resourceCount: res.length,
      swScope: sw?.scope || '',
      cacheNames, cacheHas,
      docx: typeof docx, xlsx: typeof XLSX, saveAs: typeof saveAs
    };
  })()`);
  fs.writeFileSync(path.join(HERE, 'offline-probe.json'), JSON.stringify(r, null, 2) + '\n');
  console.log(JSON.stringify(r, null, 2));
} finally {
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
