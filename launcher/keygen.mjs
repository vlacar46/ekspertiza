// Generates a new RSA release-signing key pair OUTSIDE the repository.
// The private key must never be committed or placed inside the application folder.
// Usage: node launcher/keygen.mjs --out C:\path\outside\repo\ekspertiza-release-keys [--write-public-cs]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { publicPemToDotNetXml, PROJECT_ROOT } from './release-lib.mjs';

const args = process.argv.slice(2);
function arg(name) { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : null; }
const out = arg('out');
if (!out) { console.error('Usage: node launcher/keygen.mjs --out <folder outside repository> [--write-public-cs]'); process.exit(1); }
const outAbs = path.resolve(out);
if (outAbs.toLowerCase().startsWith(PROJECT_ROOT.toLowerCase() + path.sep) || outAbs.toLowerCase() === PROJECT_ROOT.toLowerCase()) {
  console.error('Refusing to create a private signing key inside the application/repository folder.'); process.exit(1);
}
await fsp.mkdir(outAbs, { recursive: true });
const privPath = path.join(outAbs, 'release-private-key.pem');
const pubPath = path.join(outAbs, 'release-public-key.pem');
if (fs.existsSync(privPath)) { console.error('Refusing to overwrite existing private key: ' + privPath); process.exit(1); }
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 3072,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
await fsp.writeFile(privPath, privateKey, { encoding: 'utf8', mode: 0o600 });
await fsp.writeFile(pubPath, publicKey, 'utf8');
console.log('Created private key (KEEP SECRET, BACK UP OFFLINE):', privPath);
console.log('Created public key:', pubPath);
if (args.includes('--write-public-cs')) {
  const xml = publicPemToDotNetXml(publicKey);
  const cs = `// Auto-generated public verification key (safe to distribute; private key is kept outside the repository).\n// Used by EkspertizaLauncher to verify latest.json signature (RSA PKCS#1 v1.5, SHA-256) via .NET RSA.FromXmlString().\nnamespace EkspertizaLauncher {\n    internal static class TrustedPublicKey {\n        public const string PublicXml = @"${xml.replace(/"/g, '""')}";\n    }\n}\n`;
  await fsp.writeFile(path.join(PROJECT_ROOT, 'launcher', 'TrustedPublicKey.cs'), cs, 'utf8');
  console.log('Updated launcher/TrustedPublicKey.cs (rebuild launcher before publishing releases).');
}
