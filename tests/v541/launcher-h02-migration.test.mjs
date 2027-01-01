import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { runCli, makeTemp, cleanTemp, writeConfig, createApp, waitPortFree, PORT, EXE } from '../phase3/launcher-helpers.mjs';

test('H-02 launcher probe: BackupSettingsDialog Save/Cancel stay visible, non-overlapping and inside working area at 125/150/200% DPI', async (t) => {
  const r = await runCli([], ['--backup-layout-probe', '1366x728@144,1920x1040@192,1280x680@120,800x560@144,1366x728@96,1920x1040@96']);
  assert.equal(r.code, 0, r.stderr || r.stdout);
  assert.equal(r.result.ok, true);
  assert.equal(r.result.code, 'backup-layout');
  const layouts = r.result.layouts;
  assert.equal(layouts.length, 6);
  for (const l of layouts) {
    assert.equal(l.buttonsVisible, true, `buttons must be visible: ${JSON.stringify(l)}`);
    assert.equal(l.buttonsNoOverlap, true, `buttons must not overlap: ${JSON.stringify(l)}`);
    assert.equal(l.fitsWorkingArea, true, `dialog must fit working area: ${JSON.stringify(l)}`);
    assert.ok(l.saveX > l.cancelX, 'Save button sits to the right of Cancel');
    assert.ok(l.buttonY >= l.contentHeight, 'buttons must sit in the footer below scrollable content');
    assert.ok(l.buttonY + l.buttonHeight <= l.clientHeight, 'button bottom must be inside dialog client area');
    assert.ok(l.buttonY + l.buttonHeight <= l.workingHeight, 'button bottom must be inside working area');
    assert.equal(l.scrollNeeded, l.contentBottom > l.contentHeight, 'scroll flag must mirror content overflow');
  }
  const small150 = layouts.find((l) => l.workingWidth === 1366 && l.workingHeight === 728 && l.dpi === 144);
  const standard96 = layouts.find((l) => l.workingWidth === 1366 && l.dpi === 96);
  assert.equal(small150.scrollNeeded, true, 'small screen at 150% requires content scrolling, not clipped buttons');
  assert.equal(standard96.scrollNeeded, false, 'standard 100% layout fits without scrolling');
});

test('L-07 migration probe: scans all profile subdirectories, keeps port/origin match, ignores unrelated origins and missing roots', async (t) => {
  const temp = await makeTemp('ekp-v541-mig-');
  t.after(() => cleanTemp(temp));
  const rootA = path.join(temp, 'userdataA');
  await fsp.mkdir(path.join(rootA, 'Default', 'IndexedDB', 'http_127.0.0.1_8080.indexeddb.leveldb'), { recursive: true });
  await fsp.mkdir(path.join(rootA, 'Profile Custom', 'IndexedDB', 'https_example.com_443.indexeddb.leveldb'), { recursive: true });
  const rootB = path.join(temp, 'userdataB');
  await fsp.mkdir(path.join(rootB, 'IndexedDB', 'localhost_9090.indexeddb.leveldb'), { recursive: true });
  const missing = path.join(temp, 'does-not-exist');

  const r = await runCli([], ['--migration-probe', rootA + ';' + rootB + ';' + missing, '--migration-probe-port', '8080']);
  assert.equal(r.code, 0, r.stderr || r.stdout);
  assert.equal(r.result.ok, true);
  assert.equal(r.result.code, 'migration-probe');
  assert.equal(r.result.rootsChecked, 2, 'two existing roots, missing root ignored');
  assert.equal(r.result.matchCount, 1, JSON.stringify(r.result));
  assert.equal(r.result.matches[0], path.join(rootA, 'Default', 'IndexedDB', 'http_127.0.0.1_8080.indexeddb.leveldb'));

  const r2 = await runCli([], ['--migration-probe', rootA + ';' + rootB, '--migration-probe-port', '9090']);
  assert.equal(r2.result.matchCount, 1);
  assert.equal(r2.result.matches[0], path.join(rootB, 'IndexedDB', 'localhost_9090.indexeddb.leveldb'));

  const rNo = await runCli([], ['--migration-probe', rootA, '--migration-probe-port', '9999']);
  assert.equal(rNo.result.matchCount, 0);
  assert.equal(rNo.result.rootsChecked, 1);

  // Probe without any roots must not scan real browser profiles.
  const rNone = await runCli([], ['--migration-probe', '--migration-probe-port', '8080']);
  assert.equal(rNone.result.rootsChecked, 0);
  assert.equal(rNone.result.matchCount, 0);
});

test('L-07 migration roots: --migration-root and config MigrationRoots feed detection without touching real profiles', async (t) => {
  const temp = await makeTemp('ekp-v541-migroots-');
  t.after(() => cleanTemp(temp));
  const root = path.join(temp, 'Synthetic Chromium');
  await fsp.mkdir(path.join(root, 'Profile 3', 'IndexedDB', 'http_127.0.0.1_8080.indexeddb.leveldb'), { recursive: true });

  const cli = await runCli([], ['--migration-root', root, '--migration-probe', '--migration-probe-port', '8080']);
  assert.equal(cli.result.ok, true);
  assert.equal(cli.result.matchCount, 1, JSON.stringify(cli.result));
  assert.equal(cli.result.rootsChecked, 1);

  const cfg = await writeConfig(path.join(temp, 'launcher.config.json'), { MigrationRoots: [root], Port: 8080 });
  const fromCfg = await runCli(['--config', cfg], ['--migration-probe', '--migration-probe-port', '8080']);
  assert.equal(fromCfg.result.ok, true);
  assert.equal(fromCfg.result.matchCount, 1, JSON.stringify(fromCfg.result));
  assert.equal(fromCfg.result.rootsChecked, 1);

  // Config roots are combined with an explicit probe root.
  const other = path.join(temp, 'Synthetic Other');
  await fsp.mkdir(path.join(other, 'Profile X', 'IndexedDB', 'http_127.0.0.1_8080.indexeddb.leveldb'), { recursive: true });
  const combined = await runCli(['--config', cfg], ['--migration-probe', other, '--migration-probe-port', '8080']);
  assert.equal(combined.result.rootCount, undefined);
  assert.equal(combined.result.matchCount, 2, JSON.stringify(combined.result));
  assert.equal(combined.result.rootsChecked, 2);
});

test('L-07 migration re-check: automatic no-legacy skip is re-evaluated on later start when configured roots now contain a legacy origin', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-v541-migrecheck-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.4.1' });
  const state = path.join(temp, 'state');
  await fsp.mkdir(path.join(state, 'migration'), { recursive: true });
  await fsp.writeFile(path.join(state, 'migration', 'completed.json'), JSON.stringify({ skipped: true, automatic: true, reason: 'no-legacy-browser-data' }) + '\n', 'utf8');
  const root = path.join(temp, 'Synthetic Chromium');
  await fsp.mkdir(path.join(root, 'Default', 'IndexedDB', 'http_127.0.0.1_8080.indexeddb.leveldb'), { recursive: true });
  const cfg = await writeConfig(path.join(temp, 'launcher.config.json'), { StateDir: state, Port: PORT, MigrationRoots: [root] });
  const script = path.join(temp, 'check-migration.js');
  await fsp.writeFile(script, `(async()=>{ try { for(let i=0;i<300;i++){ if(window.MigrationPage || typeof Nal==='object') break; await new Promise(r=>setTimeout(r,100)); } window.__EKS_TEST_RESULT={ok:true,isMigration:!!window.MigrationPage,href:location.href,hasDash:!!document.getElementById('dash')}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`, 'utf8');
  const result = path.join(temp, 'result.json');
  const probe = path.join(temp, 'probe.json');
  const child = spawn(EXE, ['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--webview2-probe', probe, '--webview2-test-script', script, '--webview2-test-result', result], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); } catch {}
    await waitPortFree(PORT, 5000);
  });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline && !fs.existsSync(result)) await new Promise((r) => setTimeout(r, 100));
  assert.ok(fs.existsSync(result), 'WebView2 probe result missing');
  const res = JSON.parse(await fsp.readFile(result, 'utf8'));
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.isMigration, true, 'existing automatic skip must be re-checked and migration page shown');
  assert.match(res.href, /\/ui\/migration\.html#/);
  assert.equal(res.hasDash, false);
  const log = await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8');
  assert.match(log, /Migration auto-skip re-opened to re-check legacy browser data/);
  assert.equal(fs.existsSync(path.join(state, 'migration', 'completed.json')), false);
});
