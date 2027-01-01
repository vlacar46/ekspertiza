// Audit-only launcher screenshot capture using isolated temp app/state and test hook --launcher-screenshot.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { EXE, makeTemp, createApp, writeConfig, stopChild, waitPortFree } from '../../../../tests/phase3/launcher-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const shotPath = path.join(HERE, 'screenshots', 'launcher-main-100.png');
const temp = await makeTemp('ekp-audit-launcher-');
const app = path.join(temp, 'app');
await createApp(app, { version: '5.4.0' });
const state = path.join(temp, 'state');
const cfg = path.join(temp, 'launcher.config.json');
await writeConfig(cfg, { StateDir: state, Port: 18089, UpdateManifestUrl: '', CheckIntervalHours: 6 });
const child = spawn(EXE, [
  '--root', app, '--state', state, '--config', cfg, '--port', '18089',
  '--no-desktop-shortcut', '--no-startup-update', '--no-auto-tray',
  '--external-browser', '--browser-no-launch', '--launcher-theme', 'light',
  '--launcher-screenshot', shotPath,
], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
try {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && !fs.existsSync(shotPath)) await new Promise(r => setTimeout(r, 150));
  if (!fs.existsSync(shotPath)) throw new Error('launcher screenshot not produced; log=' + (fs.existsSync(path.join(state, 'logs', 'launcher.log')) ? await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8') : 'no log'));
  console.log('launcher screenshot', shotPath, fs.statSync(shotPath).size);
} finally {
  await stopChild(child);
  await waitPortFree(18089, 3000).catch(() => {});
  await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
}
