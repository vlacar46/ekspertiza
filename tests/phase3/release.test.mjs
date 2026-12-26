import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readZip } from '../support/zip.mjs';
import { sha256, verifyManifestBytes, PROJECT_ROOT } from '../../launcher/release-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RELEASE_CLI = path.join(PROJECT_ROOT, 'launcher', 'release.mjs');

function runNode(args, cwd = PROJECT_ROOT) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, out, err }));
  });
}

test('Phase 3 release CLI: builds production-only ZIP, signs exact latest.json, verifies', { timeout: 60000 }, async (t) => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ekp-p3-release-'));
  t.after(() => fsp.rm(temp, { recursive: true, force: true }).catch(() => {}));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const keyPath = path.join(temp, 'private.pem');
  await fsp.writeFile(keyPath, privateKey, 'utf8');
  const outDir = path.join(temp, 'release');
  const baseUrl = 'https://example.invalid/releases/download/v5.0.0';
  const r = await runNode([RELEASE_CLI, '--key', keyPath, '--base-url', baseUrl, '--out', outDir]);
  assert.equal(r.code, 0, r.err + r.out);
  const version = JSON.parse(await fsp.readFile(path.join(PROJECT_ROOT, 'version.json'), 'utf8'));
  const manifestBytes = await fsp.readFile(path.join(outDir, 'latest.json'));
  const sig = await fsp.readFile(path.join(outDir, 'latest.json.sig'), 'utf8');
  assert.equal(verifyManifestBytes(manifestBytes, sig, publicKey), true);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.app, 'ekspertiza');
  assert.equal(manifest.version, version.version);
  assert.equal(manifest.releaseId, version.releaseId);
  assert.equal(manifest.releaseDate, version.releaseDate);
  assert.equal(manifest.package.filename, `Ekspertiza-${version.version}.zip`);
  assert.equal(manifest.package.url, baseUrl + '/' + manifest.package.filename);
  const zipBuf = await fsp.readFile(path.join(outDir, manifest.package.filename));
  assert.equal(manifest.package.size, zipBuf.length);
  assert.equal(manifest.package.sha256, sha256(zipBuf));
  assert.equal(manifest.package.sha256, sha256(await fsp.readFile(path.join(outDir, manifest.package.filename))));
  const entries = readZip(zipBuf);
  const names = entries.map((e) => e.name);
  for (const required of ['index.html', 'version.json', 'js/app.js', 'js/storage.js', 'sw.js', 'style.css', 'ui/shortcuts.js', 'core/utils.js', 'data/dokument_tekstovi.js', 'img/varta.png']) {
    assert.ok(names.includes(required), 'package includes ' + required);
  }
  assert.ok(names.every((n) => !n.startsWith('tests/') && !n.startsWith('launcher/') && !n.startsWith('dist/') && n !== 'x.bat' && !n.startsWith('.')), 'production-only package');
  assert.ok(names.every((n) => /\.(html|htm|css|js|json|png|jpg|jpeg|gif|svg|ico|ttf|woff|woff2|txt|md)$/i.test(n)));
  for (const removed of ['look-classic.css', 'js/vendor/jspdf.umd.min.js', 'data/editorakumulatora.html', 'data/editortekstova.html']) {
    assert.equal(names.includes(removed), false, 'cleanup: production ZIP must not include ' + removed);
  }
  assert.equal(names.some((n) => n.startsWith('js/vendor/')), false, 'cleanup: no duplicate vendor tree in ZIP');
  // tampered manifest or signature fails verification
  const tampered = Buffer.from(manifestBytes.toString('utf8').replace('"version": "' + version.version + '"', '"version": "9.9.9"'));
  assert.equal(verifyManifestBytes(tampered, sig, publicKey), false);
  assert.equal(verifyManifestBytes(manifestBytes, sig, crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).publicKey), false);
});

test('Phase 3 release CLI: refuses signing key located inside the repository', { timeout: 30000 }, async () => {
  const fakeInside = path.join(PROJECT_ROOT, 'tests', 'phase3', 'should-not-exist-private-key.pem');
  const r = await runNode([RELEASE_CLI, '--key', fakeInside, '--base-url', 'https://example.invalid/releases/download/v5.0.0', '--out', path.join(os.tmpdir(), 'ekp-unused-release')]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /Refusing to use a private key located inside/i);
  assert.equal(fs.existsSync(fakeInside), false);
});
