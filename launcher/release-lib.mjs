// Dependency-free release packaging and RSA signing helpers for Ekspertiza.
// Private signing keys are NEVER read from the repository unless explicitly passed by path/pem
// (keep production keys outside the project; tests generate ephemeral keys in temp dirs).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const APP_ROOT_FILES = [
  'index.html', 'style.css', 'ux.css', 'look-linear.css', 'look-classic.css', 'manifest.json', 'sw.js',
  'icon-192.png', 'icon-512.png', 'icon.ico', 'README.txt', 'version.json',
];
export const APP_DIRS = ['core', 'orders', 'customers', 'batteries', 'testing', 'storage', 'history', 'statistics', 'documents', 'pdf', 'settings', 'ui', 'js', 'data', 'fonts', 'img'];
export const ALLOWED_EXTS = new Set(['.html', '.htm', '.css', '.js', '.json', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.ttf', '.woff', '.woff2', '.txt', '.md']);

export function readVersion(root) {
  const p = path.join(root, 'version.json');
  const v = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (!v || v.app !== 'ekspertiza' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(v.version || '')) throw new Error('Invalid version.json at ' + p);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.releaseDate || '')) throw new Error('Invalid releaseDate in ' + p);
  return v;
}

/** Collect the production web application files only (no tests, launcher, docs, backups, state). */
export function collectAppFiles(root) {
  const files = [];
  const add = (rel) => {
    const abs = path.join(root, rel.split('/').join(path.sep));
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return;
    const ext = path.extname(rel).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) throw new Error('Unexpected production file extension: ' + rel);
    files.push({ name: rel, data: fs.readFileSync(abs) });
  };
  for (const f of APP_ROOT_FILES) add(f);
  for (const dir of APP_DIRS) {
    const absDir = path.join(root, dir);
    if (!fs.existsSync(absDir)) continue;
    const walk = (dirAbs, prefix) => {
      for (const ent of fs.readdirSync(dirAbs, { withFileTypes: true })) {
        if (ent.name.startsWith('.')) continue;
        if (ent.name.endsWith('.tmp') || ent.name.endsWith('.part')) continue;
        const abs = path.join(dirAbs, ent.name);
        const rel = prefix + '/' + ent.name;
        if (ent.isDirectory()) walk(abs, rel);
        else if (ent.isFile()) add(rel);
      }
    };
    walk(absDir, dir);
  }
  if (!files.some(f => f.name === 'index.html') || !files.some(f => f.name === 'version.json')) throw new Error('index.html/version.json missing in ' + root);
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return files;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function dosDateTime(isoDate) {
  const d = isoDate ? new Date(isoDate + 'T00:00:00Z') : new Date('2026-01-01T00:00:00Z');
  const year = Math.max(1980, d.getUTCFullYear());
  const date = ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  return { date, time: 0 };
}

/** Deterministic ZIP writer (deflate) for release packages; returns Buffer. */
export function buildZipBuffer(files, releaseDate) {
  const dt = dosDateTime(releaseDate);
  const localParts = []; const centralParts = []; let offset = 0;
  const sorted = files.slice().sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const f of sorted) {
    const name = f.name.replace(/\\/g, '/');
    if (!name || name.startsWith('/') || name.includes('..') || name.includes(':')) throw new Error('Unsafe archive entry name: ' + name);
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data);
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8); lh.writeUInt16LE(dt.time, 10); lh.writeUInt16LE(dt.date, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x031E, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt16LE(dt.time, 12); ch.writeUInt16LE(dt.date, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8); eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, cd, eocd]);
}

export function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

export function makeManifest({ root, packageBuffer, packageName, baseUrl, sha256Override }) {
  const v = readVersion(root);
  const name = packageName || `Ekspertiza-${v.version}.zip`;
  if (!/^[A-Za-z0-9._-]+\.zip$/.test(name)) throw new Error('Invalid package name: ' + name);
  const buf = packageBuffer;
  const sha = sha256Override || sha256(buf);
  return {
    schema: 1, app: 'ekspertiza', version: v.version, releaseId: v.releaseId || '', releaseDate: v.releaseDate,
    notes: v.notes || '',
    package: { url: String(baseUrl || '').replace(/\/+$/, '') + '/' + name, filename: name, size: buf ? buf.length : 0, sha256: sha },
  };
}

/** Sign an exact latest.json byte sequence with RSA PKCS#1 v1.5 SHA-256. */
export function signManifestBytes(manifestBytes, privateKeyPem) {
  return crypto.sign('sha256', manifestBytes, { key: privateKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING }).toString('base64');
}
export function verifyManifestBytes(manifestBytes, signatureBase64, publicKeyPem) {
  try {
    return crypto.verify('sha256', manifestBytes, { key: publicKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(String(signatureBase64 || '').trim(), 'base64'));
  } catch { return false; }
}

/** Write latest.json + latest.json.sig for a given manifest object; returns signed bytes. */
export async function writeSignedManifest(outDir, manifest, privateKeyPem) {
  await fsp.mkdir(outDir, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const sig = signManifestBytes(bytes, privateKeyPem);
  await fsp.writeFile(path.join(outDir, 'latest.json'), bytes);
  await fsp.writeFile(path.join(outDir, 'latest.json.sig'), sig + '\n', 'utf8');
  return { bytes, signatureBase64: sig };
}

/**
 * Build a full release directory: package ZIP + signed latest.json/latest.json.sig + release-info.json.
 * `buildPackage(iv)` may return a Buffer to override the standard package (used for test fixtures).
 */
export async function createRelease({ root, outDir, privateKeyPem, baseUrl, packageName, buildPackage, manifestMutator, packageBufferOverride }) {
  if (!privateKeyPem) throw new Error('privateKeyPem is required');
  if (!baseUrl) throw new Error('baseUrl is required');
  const v = readVersion(root);
  await fsp.mkdir(outDir, { recursive: true });
  const files = collectAppFiles(root);
  const buffer = packageBufferOverride || (typeof buildPackage === 'function' ? buildPackage(files, v) : buildZipBuffer(files, v.releaseDate));
  const name = packageName || `Ekspertiza-${v.version}.zip`;
  const manifest = makeManifest({ root, packageBuffer: buffer, packageName: name, baseUrl });
  if (typeof manifestMutator === 'function') manifestMutator(manifest);
  await fsp.writeFile(path.join(outDir, name), buffer);
  const signed = await writeSignedManifest(outDir, manifest, privateKeyPem);
  const info = {
    version: v.version, releaseId: v.releaseId, releaseDate: v.releaseDate, package: name, size: buffer.length,
    sha256: sha256(buffer), manifestSha256: sha256(signed.bytes), files: files.length,
  };
  await fsp.writeFile(path.join(outDir, 'release-info.json'), JSON.stringify(info, null, 2) + '\n', 'utf8');
  return { ...info, manifest, manifestPath: path.join(outDir, 'latest.json'), signaturePath: path.join(outDir, 'latest.json.sig'), packagePath: path.join(outDir, name) };
}

/** PEM public key -> .NET RSA XML (<RSAKeyValue>...) */
export function publicPemToDotNetXml(publicKeyPem) {
  const jwk = crypto.createPublicKey(publicKeyPem).export({ format: 'jwk' });
  const b64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('base64');
  return `<RSAKeyValue><Modulus>${b64u(jwk.n)}</Modulus><Exponent>${b64u(jwk.e)}</Exponent></RSAKeyValue>`;
}
