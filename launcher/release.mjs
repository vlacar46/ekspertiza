// Release builder CLI. Reads authoritative version from version.json and signs latest.json
// with a private RSA key kept OUTSIDE the repository.
// Usage:
//   node launcher/release.mjs --key C:\path\outside\repo\release-private-key.pem \
//      --base-url https://github.com/<owner>/<repo>/releases/download/v5.0.0 \
//      --out dist/releases/5.0.0 [--root .]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRelease, readVersion, PROJECT_ROOT } from './release-lib.mjs';

function arg(name, def = null) {
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--' + name) return a[i + 1] !== undefined ? a[i + 1] : true;
    if (a[i].startsWith('--' + name + '=')) return a[i].slice(name.length + 3);
  }
  return def;
}
if (arg('help')) {
  console.log('Usage: node launcher/release.mjs --key <private-key.pem> --base-url <https://.../download/vX.Y.Z> [--out dist/releases/X.Y.Z] [--root .]');
  process.exit(0);
}
const root = path.resolve(arg('root', PROJECT_ROOT));
const keyPath = arg('key');
const baseUrl = arg('base-url');
if (!keyPath || !baseUrl) { console.error('--key <private-key.pem> and --base-url <url> are required. Use --help.'); process.exit(1); }
if (path.resolve(keyPath).toLowerCase().startsWith(root.toLowerCase() + path.sep)) {
  console.error('Refusing to use a private key located inside the application/repository folder. Keep signing keys outside.');
  process.exit(1);
}
const version = readVersion(root).version;
const outDir = path.resolve(arg('out', path.join(PROJECT_ROOT, 'dist', 'releases', version)));
const privateKeyPem = await fsp.readFile(path.resolve(keyPath), 'utf8');
const rel = await createRelease({ root, outDir, privateKeyPem, baseUrl });
console.log('Release built:', rel.version, rel.releaseId);
console.log('Package:', rel.packagePath, rel.size, 'bytes', 'sha256', rel.sha256);
console.log('Manifest:', rel.manifestPath);
console.log('Signature:', rel.signaturePath);
console.log('Publish all three files together:', rel.package, 'latest.json', 'latest.json.sig');
console.log('UpdateManifestUrl for launcher.config.json:', String(baseUrl).replace(/\/+$/, '') + '/latest.json');
