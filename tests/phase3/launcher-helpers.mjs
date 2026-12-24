// Phase 3 launcher test helpers (Node built-ins only).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collectAppFiles, publicPemToDotNetXml, PROJECT_ROOT } from '../../launcher/release-lib.mjs';

export { PROJECT_ROOT };
export const EXE = path.join(PROJECT_ROOT, 'launcher', 'bin', 'EkspertizaLauncher.exe');
export const PORT = 8080;
const defaultDesktopDir = path.join(os.tmpdir(), 'ekp-p3-desktop-' + process.pid);
let projectFilesCache = null;

function withIsolatedDesktop(args, desktopDir) {
  if (desktopDir) return [...args, '--desktop-dir', desktopDir];
  if (args.includes('--desktop-dir') || args.includes('--no-desktop-shortcut')) return args;
  fs.mkdirSync(defaultDesktopDir, { recursive: true });
  return [...args, '--desktop-dir', defaultDesktopDir];
}

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

export function readShortcut(lnkPath) {
  const script = [
    "$ErrorActionPreference='Stop'",
    "$s=(New-Object -ComObject WScript.Shell).CreateShortcut(" + psQuote(lnkPath) + ")",
    "[pscustomobject]@{TargetPath=$s.TargetPath;WorkingDirectory=$s.WorkingDirectory;IconLocation=$s.IconLocation;Arguments=$s.Arguments;WindowStyle=$s.WindowStyle;Description=$s.Description} | ConvertTo-Json -Compress",
  ].join('; ');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, (err, stdout, stderr) => {
      if (err) { reject(new Error('readShortcut failed: ' + (stderr || err.message))); return; }
      try { resolve(JSON.parse(String(stdout).replace(/^\uFEFF/, '').trim())); }
      catch (e) { reject(new Error('readShortcut JSON parse failed: ' + String(stdout))); }
    });
  });
}
function projectFiles() {
  if (!projectFilesCache) projectFilesCache = collectAppFiles(PROJECT_ROOT);
  return projectFilesCache;
}

export async function makeTemp(prefix = 'ekp-p3-') {
  return await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function createApp(dir, { version = '5.0.0', marker = '', notes = null } = {}) {
  for (const f of projectFiles()) {
    let data = f.data;
    if (f.name === 'version.json') {
      const v = JSON.parse(data.toString('utf8'));
      v.version = version;
      v.releaseId = 'test-' + version;
      v.notes = notes || ('test release ' + version);
      data = Buffer.from(JSON.stringify(v, null, 2) + '\n', 'utf8');
    } else if (f.name === 'js/app.js' && marker) {
      data = Buffer.concat([data, Buffer.from('\nwindow.__EKS_TEST_MARKER = ' + JSON.stringify(marker) + ';\n', 'utf8')]);
    }
    const p = path.join(dir, f.name);
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, data);
  }
  return dir;
}

export async function makeKeys(dir) {
  const { publicKey, privateKey } = await import('node:crypto').then((crypto) => crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }));
  await fsp.mkdir(dir, { recursive: true });
  const pubXmlPath = path.join(dir, 'test-public.xml');
  const privatePath = path.join(dir, 'test-private.pem');
  await fsp.writeFile(pubXmlPath, publicPemToDotNetXml(publicKey), 'utf8');
  await fsp.writeFile(privatePath, privateKey, 'utf8');
  return { publicKey, privateKey, pubXmlPath, privatePath };
}

export async function writeConfig(file, cfg) {
  const base = {
    UpdateManifestUrl: '', TrustedPublicKeyPath: '', StateDir: '', Port: PORT,
    MinFreeSpaceReserveBytes: 16 * 1024 * 1024, HttpTimeoutSeconds: 8, CheckIntervalHours: 6,
    AutoDownloadUpdates: true, AutoOpenBrowser: false, MaxPackageBytes: 200 * 1024 * 1024,
  };
  await fsp.writeFile(file, JSON.stringify({ ...base, ...cfg }, null, 2), 'utf8');
  return file;
}

export function runLauncher(args, { timeout = 60000, desktopDir = null, exe = EXE } = {}) {
  return new Promise((resolve) => {
    const child = spawn(exe, withIsolatedDesktop(args, desktopDir), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '', stdout = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    let done = false;
    const finish = (code, signal, timedOut = false) => {
      if (done) return; done = true; clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    };
    const timer = setTimeout(() => { try { child.kill(); } catch {} setTimeout(() => finish(null, null, true), 1500); }, timeout);
    child.on('close', (code, signal) => finish(code, signal));
    child.on('error', (e) => { stderr += String(e && e.message || e); finish(-1, null); });
  });
}

export async function runCli(commonArgs, modeArgs, { timeout = 60000, desktopDir = null, exe = EXE } = {}) {
  const rp = path.join(os.tmpdir(), 'ekp-p3-result-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.json');
  let result = null;
  try {
    const proc = await runLauncher([...modeArgs, ...commonArgs, '--result', rp], { timeout, desktopDir, exe });
    try { result = JSON.parse(await fsp.readFile(rp, 'utf8')); } catch {}
    return { ...proc, result, resultPath: rp };
  } finally {
    try { await fsp.unlink(rp); } catch {}
  }
}

export async function waitFileJson(file, predicate, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(file)) {
        const j = JSON.parse(await fsp.readFile(file, 'utf8'));
        if (!predicate || predicate(j)) return j;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timeout waiting for JSON file ' + file);
}

export async function spawnServe(commonArgs, { timeout = 15000, desktopDir = null, exe = EXE } = {}) {
  const rp = path.join(os.tmpdir(), 'ekp-p3-serve-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.json');
  const child = spawn(exe, withIsolatedDesktop(['--serve', ...commonArgs, '--result', rp], desktopDir), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });
  let result = null;
  try {
    result = await waitFileJson(rp, (j) => j && (j.ok === true || j.ok === false), timeout);
    return { child, result, resultPath: rp, stderr: () => stderr };
  } catch (e) {
    try { child.kill(); } catch {}
    throw new Error(e.message + ' stderr=' + stderr);
  }
}

export async function stopChild(child) {
  if (!child) return;
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(); } };
    child.once('exit', done);
    try { child.kill(); } catch {}
    setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 1000);
    setTimeout(done, 3500);
  });
}

export async function cleanupResultFile(resultPath) { try { await fsp.unlink(resultPath); } catch {} }

export async function waitPortFree(port = PORT, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const busy = await new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
      s.on('error', () => resolve(false));
      s.setTimeout(300, () => { s.destroy(); resolve(false); });
    });
    if (!busy) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

export async function fetchText(url) {
  const r = await fetch(url);
  return { status: r.status, text: await r.text(), headers: Object.fromEntries(r.headers.entries()) };
}

export function listSiblingTempDirs(appRoot) {
  const parent = path.dirname(appRoot);
  return fs.readdirSync(parent).filter((n) => n.startsWith('.ekspertiza-'));
}

export async function cleanTemp(dir) {
  try { await fsp.rm(dir, { recursive: true, force: true }); } catch {}
}
