import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { BrowserSession } from '../support/browser.mjs';
import {
  EXE, PORT, PROJECT_ROOT, makeTemp, createApp, writeConfig, makeKeys, waitPortFree, stopChild,
} from './launcher-helpers.mjs';
import { startServer } from '../support/server.mjs';
import { createRelease } from '../../launcher/release-lib.mjs';

async function clean(dir) { try { await fsp.rm(dir, { recursive: true, force: true }); } catch {} }
function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
    setTimeout(resolve, 2000);
  });
}
function killTreeFast(child) {
  if (!child || child.exitCode !== null) return;
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 }); } catch {}
}
async function waitFileFast(file, timeout = 60000, interval = 10) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error('Timeout waiting for file ' + file);
}
async function completedMigration(state) {
  await fsp.mkdir(path.join(state, 'migration'), { recursive: true });
  await fsp.writeFile(path.join(state, 'migration', 'completed.json'), '{"skipped":true}\n', 'utf8');
}
async function waitFile(file, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('Timeout waiting for file ' + file);
}
function spawnGui(args) {
  const child = spawn(EXE, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.stderr.on('data', (d) => { out += d.toString(); });
  child.output = () => out;
  return child;
}
async function makeScript(dir, source, name = 'wv2-test-script.js') {
  const p = path.join(dir, name);
  await fsp.writeFile(p, source, 'utf8');
  return p;
}
async function psRun(script, timeout = 120000) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}
async function makeJpegs(specs) {
  const arr = specs.map((s) => `@(${s.w},${s.h},${s.q},${s.n},${s.seed || 1})`).join(',');
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Drawing; $specs=@(${arr}); foreach($s in $specs){ $bmp=New-Object System.Drawing.Bitmap([int]$s[0],[int]$s[1]); $g=[System.Drawing.Graphics]::FromImage($bmp); $rnd=New-Object System.Random([int]$s[4]); $g.Clear([System.Drawing.Color]::FromArgb(220,230,240)); for($i=0;$i -lt [int]$s[3];$i++){ $c=[System.Drawing.Color]::FromArgb($rnd.Next(256),$rnd.Next(256),$rnd.Next(256)); $br=New-Object System.Drawing.SolidBrush($c); $x=$rnd.Next([int]$s[0]); $y=$rnd.Next([int]$s[1]); $w=[Math]::Max(2,[int]($rnd.Next([int]$s[0]/8)+2)); $h=[Math]::Max(2,[int]($rnd.Next([int]$s[1]/8)+2)); $g.FillEllipse($br,$x,$y,$w,$h); $br.Dispose() }; $g.Dispose(); $codec=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object {$_.MimeType -eq 'image/jpeg'}; $ep=New-Object System.Drawing.Imaging.EncoderParameters(1); $ep.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality,[long]$s[2]); $ms=New-Object System.IO.MemoryStream; $bmp.Save($ms,$codec,$ep); $bmp.Dispose(); [Convert]::ToBase64String($ms.ToArray()) }`;
  const out = await psRun(script);
  const lines = out.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean);
  return lines.map((b64, i) => ({ base64: b64, dataUrl: 'data:image/jpeg;base64,' + b64, ...specs[i] }));
}
function sourceSeedExpression(jpegs, opts) {
  const params = {
    jpegs: jpegs.map((j) => j.dataUrl),
    orderCount: opts.orderCount, historyCount: opts.historyCount,
    photoRecordCount: opts.photoRecordCount, backupCount: opts.backupCount,
    photosPerRecord: opts.photosPerRecord || 2,
  };
  return `(async()=>{ const P=${JSON.stringify(params)}; await EkspertizaDB.init(); const iso=i=>new Date(Date.UTC(2026,0,1,0,0,i)).toISOString(); const nalozi={}; const keys=[]; for(let i=0;i<P.orderCount;i++){ const broj=(i+1)+'-26'; keys.push(broj); nalozi[broj]={broj,vreme:iso(i),f:{f_id_br:broj,f_korisnik:'KUPAC '+i,f_model:'VARTA TEST 60',f_telefon:'060'+String(i).padStart(7,'0'),f_d_prijem:'24.12.2026.'}}; } const hist=[]; for(let i=0;i<P.historyCount;i++){ const broj=keys[i%keys.length]; hist.push({doc:'EKSPERTIZA',broj,korisnik:'KUPAC '+(i%P.orderCount),model:'VARTA TEST 60',zakljucak:'ZAKLJUCAK '+i,vreme:iso(1000+i),id:100000+i,f:{f_id_br:broj,f_korisnik:'KUPAC '+(i%P.orderCount),f_model:'VARTA TEST 60',f_d_prijem:'24.12.2026.',m_zakljucak:'ZAKLJUCAK '+i},c:{prijem:['1,28','1,27','1,28','1,28','1,28','1,28']}}); } const settings={naziv:'VELIKI TEST',adresa:'TEST ADRESA',mesto:'NOVI SAD',tel:'011',email:'test@example.invalid',serviseri:'TEST SERVISER',tema:'light',akcent:'plava',izgled:'modern',efekti:false,logoPdf:true,logoData:'',tx:{},reversRok:'8',oprema:'',vansud:'',granice:{}}; const kvMap={nalozi,istorija_ekspertiza:hist,ekspertiza_podesavanja_servisa:settings,potpisi:{'TEST SERVISER':'data:image/png;base64,AAAA'},preuzimanje:{'1-26':{dat:'24.12.2026.',nap:''}},nalozi_zatvoreni:{},zadnji_br:String(P.orderCount),zadnji_br_god:'26',prodavci_dodati:[],prodavci_uklonjeni:[],custom_templates:[],tpl_use:{},setup_done:true,aktivni_serviser:'TEST SERVISER',doc:'EKSPERTIZA',draft_v3:null}; const kvEntries=Object.entries(kvMap).map(([key,value])=>({key,value})); const photoRecords=[]; for(let i=0;i<P.photoRecordCount;i++){ const key='nalog:'+keys[i%keys.length]; const photos=[]; for(let j=0;j<P.photosPerRecord;j++){ photos.push({d:P.jpegs[(i+j)%P.jpegs.length],w:1600,h:1200}); } photoRecords.push({key,photos,updated:1700000000000+i}); } const backups=[]; for(let i=0;i<P.backupCount;i++){ backups.push({id:'auto-test-'+String(i).padStart(2,'0'),createdAt:iso(5000+i),kind:'auto',snapshot:{format:'ekspertiza-backup',version:5,createdAt:iso(5000+i),photosIncluded:false,kv:[{key:'ekspertiza_podesavanja_servisa',value:settings}],photos:[]}}); } const db=await new Promise((res,rej)=>{ const r=indexedDB.open('ekspertiza-v5',1); r.onupgradeneeded=()=>{ const d=r.result; if(!d.objectStoreNames.contains('podaci'))d.createObjectStore('podaci',{keyPath:'key'}); if(!d.objectStoreNames.contains('fotografije'))d.createObjectStore('fotografije',{keyPath:'key'}); if(!d.objectStoreNames.contains('rezervne_kopije'))d.createObjectStore('rezervne_kopije',{keyPath:'id'}); }; r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); await new Promise((res,rej)=>{ const tx=db.transaction(['podaci','fotografije','rezervne_kopije'],'readwrite'); const a=tx.objectStore('podaci'),b=tx.objectStore('fotografije'),c=tx.objectStore('rezervne_kopije'); a.clear(); b.clear(); c.clear(); kvEntries.forEach(x=>a.put(x)); photoRecords.forEach(x=>b.put(x)); backups.forEach(x=>c.put(x)); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); tx.onabort=()=>rej(tx.error||new Error('abort')); }); db.close(); return {kv:kvEntries.length,photos:photoRecords.length,photoItems:P.photoRecordCount*P.photosPerRecord,backups:backups.length}; })()`;
}
async function openSourcePageAndSeed(page, token, jpegs, opts) {
  await page.navigate('http://127.0.0.1:8080/ui/migration.html#source=' + token);
  await page.waitFor("window.EkspertizaDB && window.MigrationPage && document.getElementById('btnPrepare')", { timeout: 20000 });
  const seeded = await page.evaluate(sourceSeedExpression(jpegs, opts));
  const summary = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
  return { seeded, summary };
}
async function uploadPreparedSource(page) {
  await page.evaluate("document.getElementById('btnPrepare').click()");
  await page.waitFor("!document.getElementById('btnUpload').disabled", { timeout: 60000 });
  await page.evaluate("document.getElementById('btnUpload').click()");
  await page.waitFor("document.getElementById('msg').textContent.includes('Podaci su poslati') || document.getElementById('error').textContent.length>0", { timeout: 120000 });
  const err = await page.evaluate("document.getElementById('error').textContent");
  if (err) throw new Error('source upload error: ' + err);
}
function partialRawUpload(token, { total = 500000, send = 1000 } = {}) {
  return new Promise((resolve) => {
    const sock = net.connect(PORT, '127.0.0.1', () => {
      const headers = `POST /api/migration/upload HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nX-Migration-Token: ${token}\r\nContent-Type: application/json\r\nContent-Length: ${total}\r\nConnection: close\r\n\r\n`;
      sock.write(headers);
      sock.write('{"broken":"' + 'x'.repeat(Math.max(1, send)));
      setTimeout(() => { try { sock.destroy(); resolve(); } catch { resolve(); } }, 80);
    });
    sock.on('error', () => resolve());
    setTimeout(() => { try { sock.destroy(); } catch {} resolve(); }, 3000);
  });
}
async function getMigrationStatus(token) {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/migration/status`, { headers: { 'X-Migration-Token': token } });
  return await r.json();
}
async function processMemoryForTree(pid, stateDir) {
  const esc = (s) => String(s).replace(/'/g, "''");
  const script = `$sum=0; $p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){$sum += $p.WorkingSet64}; Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like '*${esc(stateDir)}*' } | ForEach-Object { $q=Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if($q){$sum += $q.WorkingSet64} }; Write-Output $sum`;
  const out = await psRun(script, 30000);
  const n = Number(String(out).trim());
  return Number.isFinite(n) ? n : null;
}
async function appVersion(app) {
  return JSON.parse(await fsp.readFile(path.join(app, 'version.json'), 'utf8')).version;
}
async function updateScenario(t, { installed = '5.1.1', candidate = '5.1.2', offline = false, badSignature = false } = {}) {
  const temp = await makeTemp('ekp-wv2-upd-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: installed, marker: 'v' + installed.replace(/\./g, '') });
  const state = path.join(temp, 'state');
  await completedMigration(state);
  const keys = await makeKeys(path.join(temp, 'keys'));
  await fsp.mkdir(path.join(state, 'WebView2'), { recursive: true });
  await fsp.writeFile(path.join(state, 'WebView2', 'profile-persistence-marker.txt'), 'keep\n', 'utf8');
  let server = null;
  if (!offline) {
    server = await startServer({ root: temp, port: 0, quiet: true });
    t.after(async () => { try { await server.close(); } catch {} });
    const src = path.join(temp, 'src-' + candidate);
    await createApp(src, { version: candidate, marker: 'v' + candidate.replace(/\./g, '') });
    await createRelease({
      root: src, outDir: path.join(temp, 'release'), privateKeyPem: keys.privateKey,
      baseUrl: server.url('/release'),
    });
    if (badSignature) await fsp.writeFile(path.join(temp, 'release', 'latest.json.sig'), 'AAAA\n', 'utf8');
  }
  const manifestUrl = offline ? 'http://127.0.0.1:9/release/latest.json' : server.url('/release/latest.json');
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, {
    StateDir: state, Port: PORT, UpdateManifestUrl: manifestUrl,
    TrustedPublicKeyPath: keys.pubXmlPath, AutoDownloadUpdates: true,
  });
  const script = await makeScript(temp, `(async()=>{ try { for(let i=0;i<200;i++){ if(typeof window.__EKS_TEST_MARKER!=='undefined' && typeof DASH==='object') break; await new Promise(r=>setTimeout(r,100)); } const v=await (await fetch('/version.json',{cache:'no-store'})).json(); window.__EKS_TEST_RESULT={ok:true,marker:window.__EKS_TEST_MARKER||'',version:v.version,title:document.title,href:location.href,origin:location.origin}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
  return { temp, app, state, cfg, script, result: path.join(temp, 'result.json'), probe: path.join(temp, 'probe.json'), candidate };
}

export function registerWebView2Tests(test) {

test('Phase 3.3 WebView2: standalone window, runtime, persistent user data outside appRoot', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-start-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.1.1', marker: 'v511' });
  const state = path.join(temp, 'state');
  await completedMigration(state);
  const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const script = await makeScript(temp, `(async()=>{ try { for(let i=0;i<200;i++){ if(typeof window.__EKS_TEST_MARKER!=='undefined' && document.getElementById('dash')) break; await new Promise(r=>setTimeout(r,100)); } let swReady=false, cacheKeys=[], apiCached=null; try { const reg=await Promise.race([navigator.serviceWorker.ready, new Promise(r=>setTimeout(r,5000))]); swReady=!!(reg && reg.active); cacheKeys=await caches.keys(); try{ await fetch('/api/migration/status',{cache:'no-store'}); }catch(e){} await new Promise(r=>setTimeout(r,250)); apiCached=await caches.match('/api/migration/status').then(x=>!!x); } catch(e) {} window.open('https://example.com/ekspertiza-external','_blank'); await new Promise(r=>setTimeout(r,250)); try{ location.href='file:///C:/Windows/win.ini'; }catch(e){} await new Promise(r=>setTimeout(r,400)); window.__EKS_TEST_RESULT={ok:true,title:document.title,marker:window.__EKS_TEST_MARKER||'',href:location.href,origin:location.origin,hasDash:!!document.getElementById('dash'),hasWebMessages:!!(window.chrome&&window.chrome.webview),swReady,cacheKeys,apiCached}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
  const result = path.join(temp, 'result.json'), probe = path.join(temp, 'probe.json'), extProbe = path.join(temp, 'external-probe.txt');
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--webview2-probe', probe, '--webview2-external-probe', extProbe, '--webview2-test-script', script, '--webview2-test-result', result]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(result, 60000);
    const res = JSON.parse(await fsp.readFile(result, 'utf8'));
    const pr = JSON.parse(await fsp.readFile(probe, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.title, 'BATTERY SERVIS');
    assert.equal(res.marker, 'v511');
    assert.equal(res.origin, 'http://127.0.0.1:8080');
    assert.equal(res.href, 'http://127.0.0.1:8080/');
    assert.equal(res.hasDash, true);
    assert.equal(res.swReady, true, JSON.stringify(res));
    assert.ok(res.cacheKeys.includes('ekspertiza-v70-20270101-v5.4.1'), JSON.stringify(res.cacheKeys));
    assert.equal(res.apiCached, false, 'migration API must never be cached by Service Worker');
    assert.equal(pr.windowTitle, 'Ekspertiza');
    assert.equal(pr.windowHasIcon, true);
    assert.equal(pr.title, 'BATTERY SERVIS');
    assert.equal(pr.ok, true);
    const ext = (await fsp.readFile(extProbe, 'utf8')).trim();
    assert.equal(ext, 'https://example.com/ekspertiza-external');
    assert.ok(String(pr.runtimeVersion).length > 0);
    assert.ok(path.isAbsolute(pr.userDataFolder));
    assert.equal(pr.userDataFolder.toLowerCase().startsWith((app + path.sep).toLowerCase()), false, 'WebView2 profile must be outside appRoot');
    assert.ok(fs.existsSync(pr.userDataFolder), 'WebView2 User Data Folder created');
    const page = await fetch('http://127.0.0.1:8080/index.html');
    assert.equal(page.status, 200);
  } finally { await killTree(child); await waitPortFree(PORT, 5000); }
});

async function waitForLogMatch(file, regex, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let log = '';
  while (Date.now() < deadline) {
    try { log = await fsp.readFile(file, 'utf8'); } catch { log = ''; }
    if (regex.test(log)) return log;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timeout waiting for launcher log ' + regex + '; log tail: ' + log.slice(-2000));
}

test('Phase 3.3 WebView2: fresh start auto-skips migration when no legacy browser data exists', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-fresh-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.1.1', marker: 'v511' });
  const state = path.join(temp, 'state');
  const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const result = path.join(temp, 'result.json'), probe = path.join(temp, 'probe.json');
  const script = await makeScript(temp, `(async()=>{ try { for(let i=0;i<200;i++){ if(typeof Nal==='object' && typeof DASH==='object') break; await new Promise(r=>setTimeout(r,100)); } window.__EKS_TEST_RESULT={ok:true,title:document.title,hasDash:!!document.getElementById('dash'),isMigration:!!window.MigrationPage,href:location.href}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--skip-migration', '--webview2-probe', probe, '--webview2-test-script', script, '--webview2-test-result', result]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(result, 60000);
    const res = JSON.parse(await fsp.readFile(result, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.title, 'BATTERY SERVIS');
    assert.equal(res.hasDash, true);
    assert.equal(res.isMigration, false, 'fresh start must open the main app');
    const completed = JSON.parse(await fsp.readFile(path.join(state, 'migration', 'completed.json'), 'utf8'));
    assert.equal(completed.skipped, true);
    assert.equal(completed.automatic, true);
    assert.equal(completed.reason, 'skip-migration-option');
  } finally { await killTree(child); await waitPortFree(PORT, 5000); }
});

test('Phase 3.3 startup update: app opens immediately and update stages in background', { timeout: 120000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const s = await updateScenario(t, { installed: '5.1.1', candidate: '5.1.2' });
  const child = spawnGui(['--root', s.app, '--state', s.state, '--config', s.cfg, '--port', String(PORT), '--no-desktop-shortcut', '--webview2-probe', s.probe, '--webview2-test-script', s.script, '--webview2-test-result', s.result]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(s.result, 90000);
    const res = JSON.parse(await fsp.readFile(s.result, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.version, '5.1.1', 'installed app must open before any background update');
    assert.equal(res.marker, 'v511');
    const log = await waitForLogMatch(path.join(s.state, 'logs', 'launcher.log'), /Startup update staged in background: 5\.1\.2/);
    const serverIdx = log.indexOf('GUI static server listening');
    const wvIdx = log.indexOf('WebView2 navigation completed');
    assert.ok(serverIdx >= 0 && wvIdx > serverIdx, 'app server and WebView2 start immediately');
    assert.match(log, /Update check: installed=5\.1\.1, manifest=5\.1\.2/);
    assert.equal(await appVersion(s.app), '5.1.1', 'background check must not replace the running app');
    assert.equal(await fsp.readFile(path.join(s.state, 'WebView2', 'profile-persistence-marker.txt'), 'utf8'), 'keep\n');
  } finally { await killTree(child); await waitPortFree(PORT, 5000); }
});

test('Phase 3.3 startup update failure: background check errors never block or replace the running app', { timeout: 120000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const s = await updateScenario(t, { installed: '5.1.1', candidate: '5.1.2', badSignature: true });
  const child = spawnGui(['--root', s.app, '--state', s.state, '--config', s.cfg, '--port', String(PORT), '--no-desktop-shortcut', '--webview2-probe', s.probe, '--webview2-test-script', s.script, '--webview2-test-result', s.result]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(s.result, 90000);
    const res = JSON.parse(await fsp.readFile(s.result, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.version, '5.1.1');
    assert.equal(res.marker, 'v511');
    const log = await waitForLogMatch(path.join(s.state, 'logs', 'launcher.log'), /Startup update check failed \[signature-invalid\]/);
    assert.match(log, /WebView2 navigation completed/);
    assert.equal(await appVersion(s.app), '5.1.1');
  } finally { await killTree(child); await waitPortFree(PORT, 5000); }
});

test('Phase 3.3 startup update offline: does not block, starts installed app with WebView2', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const s = await updateScenario(t, { installed: '5.1.1', offline: true });
  const child = spawnGui(['--root', s.app, '--state', s.state, '--config', s.cfg, '--port', String(PORT), '--no-desktop-shortcut', '--webview2-probe', s.probe, '--webview2-test-script', s.script, '--webview2-test-result', s.result]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(s.result, 70000);
    const res = JSON.parse(await fsp.readFile(s.result, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.version, '5.1.1');
    assert.equal(res.marker, 'v511');
    const log = await waitForLogMatch(path.join(s.state, 'logs', 'launcher.log'), /Startup update check failed|Startup update check unavailable/i);
    assert.match(log, /WebView2 navigation completed/);
  } finally { await killTree(child); await waitPortFree(PORT, 5000); }
});

test('Phase 3.3 WebView2 runtime missing: clear fallback path records browser URL and keeps server up', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-missing-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.1.1' });
  const state = path.join(temp, 'state');
  await completedMigration(state);
  const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const browserProbe = path.join(temp, 'browser-probe.txt');
  const wvProbe = path.join(temp, 'webview2-probe.json');
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--webview2-simulate-missing', '--webview2-fallback-browser', '--browser-no-launch', '--browser-probe', browserProbe, '--webview2-probe', wvProbe]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(browserProbe, 30000);
    const url = (await fsp.readFile(browserProbe, 'utf8')).trim();
    assert.match(url, /^http:\/\/127\.0\.0\.1:8080\/#camera=[0-9a-f]{64}$/);
    assert.equal(fs.existsSync(wvProbe), false);
    const r = await fetch('http://127.0.0.1:8080/index.html');
    assert.equal(r.status, 200);
    const log = await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8');
    assert.match(log, /WebView2 Runtime unavailable/);
    assert.match(log, /test option falls back to default browser/);
  } finally { await killTree(child); await waitPortFree(PORT, 5000); }
});

test('Phase 3.3 data migration: corrupt upload retry, verified browser->WebView2 import, source untouched, app persists', { timeout: 180000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-mig-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.1.1', marker: 'v511' });
  const state = path.join(temp, 'state');
  const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const token = 'migtoken-' + Date.now();
  const probe = path.join(temp, 'probe.json');
  const result = path.join(temp, 'result.json');
  const targetScript = await makeScript(temp, `(async()=>{ const tok=${JSON.stringify(token)}; const status=async()=>await (await fetch('/api/migration/status',{cache:'no-store',headers:{'X-Migration-Token':tok}})).json(); try { if(!window.MigrationPage) throw new Error('MigrationPage not loaded'); const bad='{"format":"ekspertiza-webview2-migration"'; let r=await fetch('/api/migration/upload',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Migration-Token':tok},body:bad}); if(!r.ok) throw new Error('bad upload rejected unexpectedly'); let st=null; for(let i=0;i<120;i++){ st=await status(); if(st.pending) break; await new Promise(r=>setTimeout(r,100)); } let firstError=''; try{ await window.MigrationPage.importPending({navigate:false}); }catch(e){ firstError=String(e&&e.message||e); } if(!firstError) throw new Error('corrupt payload was not rejected'); const statsAfterBad=await EkspertizaDB.stats(); if(statsAfterBad.keys||statsAfterBad.photoRecords||statsAfterBad.backups) throw new Error('corrupt import modified target data'); const badSha=(await status()).pendingSha256; for(let i=0;i<600;i++){ st=await status(); if(st.pending && st.pendingSha256 && st.pendingSha256!==badSha) break; await new Promise(r=>setTimeout(r,100)); } if(!st.pending || st.pendingSha256===badSha) throw new Error('valid upload did not arrive'); const sum=await window.MigrationPage.importPending({navigate:false}); const raw=await window.MigrationPage.readRawStores(); const nalozi=raw.kv.find(x=>x.key==='nalozi'); const orderKey=nalozi&&nalozi.value?Object.keys(nalozi.value)[0]:''; window.__EKS_TEST_RESULT={ok:true,firstError,statsAfterBad,summary:sum,stats:await EkspertizaDB.stats(),orderKey,order:nalozi&&nalozi.value&&nalozi.value[orderKey]&&nalozi.value[orderKey].f&&nalozi.value[orderKey].f.f_korisnik,photos:raw.photos.map(p=>p.photos),backupCount:raw.backups.length,historyCount:(raw.kv.find(x=>x.key==='istorija_ekspertiza')||{}).value?.length||0}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--migration-token', token, '--webview2-probe', probe, '--webview2-test-script', targetScript, '--webview2-test-result', result]);
  const browser = await new BrowserSession({}).launch();
  let childStopped = false;
  t.after(async () => { await browser.close().catch(() => {}); if (!childStopped) await killTree(child); await waitPortFree(PORT, 5000); });
  let imported = null, sourceSummary = null;
  try {
    await waitFile(probe, 30000);
    const page = browser.page;
    await page.navigate('http://127.0.0.1:8080/index.html');
    await page.waitFor("typeof Nal==='object' && typeof DASH==='object'", { timeout: 20000 });
    const created = await page.evaluate(`(async()=>{ const skip=document.getElementById('stSkip'); if(skip)skip.click(); newNalog(); document.getElementById('f_korisnik').value='MIG KUPAC'; document.getElementById('f_model').value='VARTA MIG 60'; document.getElementById('f_telefon').value='0600000011'; refresh(); const broj=document.getElementById('f_id_br').value; await saveNalog(); try{document.getElementById('dOrder').close();}catch(e){} Sig.set('MIG SERVISER','data:image/png;base64,AAAA'); await EkspertizaDB.savePhotos('nalog:'+broj,[{d:'data:image/jpeg;base64,BBBB',w:2,h:2}]); LS.set('ekspertiza_podesavanja_servisa',{naziv:'MIG SERVIS',serviseri:'MIG SERVISER',tema:'light',granice:{}}); openOrder(broj,'REVERS'); document.getElementById('r_komentar').value='migracioni revers'; const saved=Hist.save(true); if(!saved) throw new Error('Hist.save failed'); await Hist.lastSavePromise; await EkspertizaDB.autoBackup(true); await EkspertizaDB.autoBackup(true); await EkspertizaDB.flush(); return {broj,stats:await EkspertizaDB.stats(),backups:(await EkspertizaDB.listBackups()).length,history:Hist.peek().length}; })()`);
    assert.ok(created.history >= 1, 'source has history snapshot');
    assert.ok(created.backups >= 2, 'source has backup records');
    await page.navigate('http://127.0.0.1:8080/ui/migration.html#source=' + token);
    await page.waitFor("document.getElementById('btnPrepare')", { timeout: 15000 });
    await page.evaluate("document.getElementById('btnPrepare').click()");
    await page.waitFor("!document.getElementById('btnUpload').disabled", { timeout: 30000 });
    sourceSummary = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    await page.evaluate("document.getElementById('btnUpload').click()");
    await page.waitFor("document.getElementById('msg').textContent.includes('Podaci su poslati') || document.getElementById('error').textContent.length>0", { timeout: 30000 });
    assert.equal(await page.evaluate("document.getElementById('error').textContent"), '');
    await waitFile(result, 90000);
    imported = JSON.parse(await fsp.readFile(result, 'utf8'));
    assert.equal(imported.ok, true, JSON.stringify(imported));
    assert.match(imported.firstError, /JSON|format|Neispravan/i);
    assert.deepEqual(imported.statsAfterBad, { keys: 0, photoRecords: 0, photoCount: 0, backups: 0 });
    assert.equal(imported.summary.digest, sourceSummary.digest);
    assert.equal(imported.summary.kvEntries, sourceSummary.kvEntries);
    assert.equal(imported.summary.orders, sourceSummary.orders);
    assert.equal(imported.summary.historySnapshots, sourceSummary.historySnapshots);
    assert.equal(imported.summary.photoRecords, sourceSummary.photoRecords);
    assert.equal(imported.summary.photoItems, sourceSummary.photoItems);
    assert.equal(imported.summary.photoBytes, sourceSummary.photoBytes);
    assert.equal(imported.summary.backupRecords, sourceSummary.backupRecords);
    assert.equal(imported.order, 'MIG KUPAC');
    assert.equal(imported.backupCount, created.backups);
    assert.equal(imported.historyCount, created.history);
    assert.equal(imported.photos[0][0].d, 'data:image/jpeg;base64,BBBB');
    const sourceAfter = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    assert.equal(sourceAfter.digest, sourceSummary.digest, 'source IndexedDB remains byte/content-identical');
    assert.deepEqual(await fsp.readdir(path.join(state, 'migration')), ['completed.json']);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'pending.json')), false);
    const completed = JSON.parse(await fsp.readFile(path.join(state, 'migration', 'completed.json'), 'utf8'));
    assert.equal(completed.skipped, false);
    assert.equal(completed.summary.digest, sourceSummary.digest);
    await browser.close();
    await killTree(child); childStopped = true; await waitPortFree(PORT, 5000);

    // Relaunch the same WebView2 profile: migration is complete, app opens with migrated data and works.
    const downloadDir = path.join(temp, 'downloads');
    const orderKey = imported.orderKey;
    const appResult = path.join(temp, 'app-result.json');
    const appScript = await makeScript(temp, `(async()=>{ try { for(let i=0;i<300;i++){ if(typeof Nal==='object' && typeof DASH==='object' && document.getElementById('sbCount')) break; await new Promise(r=>setTimeout(r,100)); } const k=${JSON.stringify(orderKey)}; for(let i=0;i<150 && (typeof XLSX==='undefined'||typeof docx==='undefined');i++) await new Promise(r=>setTimeout(r,100)); const order=Nal.get(k); const photos=await EkspertizaDB.getPhotos('nalog:'+k); const settings=LS.get('ekspertiza_podesavanja_servisa',{}); const backups=await EkspertizaDB.listBackups(); const hist=Hist.peek().length; newNalog(); document.getElementById('f_korisnik').value='WV2 NOVI KUPAC'; document.getElementById('f_model').value='VARTA WV2 60'; refresh(); const newKey=document.getElementById('f_id_br').value; await saveNalog(); try{document.getElementById('dOrder').close();}catch(e){} await EkspertizaDB.flush(); const newOrder=Nal.get(newKey); setDoc('EKSPERTIZA',1); document.getElementById('f_id_br').value=k; document.getElementById('f_korisnik').value='WV2 DOK KUPAC'; document.getElementById('f_model').value='VARTA WV2 60'; document.getElementById('f_d_prijem').value='24.12.2026.'; document.getElementById('m_misljenje').value='Misljenje test'; document.getElementById('m_zakljucak').value='Zakljucak test'; refresh(); const exported=await exportDoc('docx',true); let wvPrintCount=0; const origCE=document.createElement.bind(document); document.createElement=function(tag,...rest){ const el=origCE(tag,...rest); if(String(tag).toLowerCase()==='iframe'){ setTimeout(()=>{ try{ const w=el.contentWindow; if(w) w.print=()=>{ wvPrintCount++; }; }catch(e){} },0); } return el; }; const pdfExport=await exportDoc('pdf',true); const d=GeneratorDOCX.collect(); const pdfBytes=await VectorPDF.build({html:GeneratorPDF.html(d,DOCUMENT_TEXTS_ACTIVE),header:GeneratorPDF.headerHtml(d,DOCUMENT_TEXTS_ACTIVE),footer:'Test',photos:[],G:GeneratorPDF}); const pdfSig=String.fromCharCode(...pdfBytes.slice(0,5)); await EkspertizaDB.autoBackup(true); const bl=await EkspertizaDB.listBackups(); const rec=await EkspertizaDB.getBackup(bl[0].id); const valid=EkspertizaDB.validateSnapshot(rec.snapshot); await EkspertizaDB.restoreSnapshot(rec.snapshot); await EkspertizaDB.flush(); const restored=Nal.get(k); window.__EKS_TEST_RESULT={ok:true,order:order&&order.f&&order.f.f_korisnik,photos:photos.length,settings:settings.naziv,backups:backups.length,history:hist,newOrder:newOrder&&newOrder.f&&newOrder.f.f_korisnik,newKey,exported,hasXlsx:typeof XLSX!=='undefined',dashRows:(DASH.rows||[]).length,pdfExport,printCount:wvPrintCount,pdfSig,backupCount:bl.length,backupValid:valid.ok,restored:restored&&restored.f&&restored.f.f_korisnik}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
    const child2 = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--webview2-test-script', appScript, '--webview2-test-result', appResult, '--webview2-download-dir', downloadDir]);
    t.after(async () => { await killTree(child2); await waitPortFree(PORT, 5000); });
    await waitFile(appResult, 90000);
    const appRes = JSON.parse(await fsp.readFile(appResult, 'utf8'));
    assert.equal(appRes.ok, true, JSON.stringify(appRes));
    assert.equal(appRes.order, 'MIG KUPAC');
    assert.equal(appRes.photos, 1);
    assert.equal(appRes.settings, 'MIG SERVIS');
    assert.ok(appRes.backups >= created.backups);
    assert.ok(appRes.history >= created.history);
    assert.equal(appRes.newOrder, 'WV2 NOVI KUPAC');
    assert.equal(appRes.exported, true);
    assert.equal(appRes.pdfExport, true);
    assert.ok(appRes.printCount >= 1, 'WebView2 print path invoked');
    assert.equal(appRes.pdfSig, '%PDF-');
    assert.equal(appRes.backupValid, true);
    assert.equal(appRes.restored, 'MIG KUPAC');
    assert.ok(appRes.backupCount >= 1);
    // actual DOCX export download arrived through WebView2 DownloadStarting
    const deadline = Date.now() + 20000; let docxFile = null;
    while (Date.now() < deadline) {
      const files = fs.existsSync(downloadDir) ? await fsp.readdir(downloadDir) : [];
      const f = files.find((x) => /\.docx$/i.test(x));
      if (f) { docxFile = path.join(downloadDir, f); break; }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(docxFile, 'DOCX download created');
    const docxBuf = await fsp.readFile(docxFile);
    assert.ok(docxBuf.length > 1000 && docxBuf[0] === 0x50 && docxBuf[1] === 0x4b, 'valid DOCX ZIP bytes downloaded');
    await killTree(child2);
  } finally {
    await browser.close().catch(() => {});
    if (!childStopped) await killTree(child);
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3.3 migration: multiple real synthetic JPEG photos keep original bytes, dimensions, order links and render in WebView2', { timeout: 150000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-jpg-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app'); await createApp(app, { version: '5.1.1' });
  const state = path.join(temp, 'state'); const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const token = 'jpg-' + Date.now();
  const jpegs = await makeJpegs([
    { w: 64, h: 48, q: 55, n: 10, seed: 11 },
    { w: 320, h: 240, q: 75, n: 40, seed: 12 },
    { w: 800, h: 600, q: 82, n: 80, seed: 13 },
    { w: 1600, h: 1200, q: 90, n: 150, seed: 14 },
  ]);
  if (t.diagnostic) t.diagnostic('JPEG sizes: ' + jpegs.map((j) => `${j.w}x${j.h}=${Buffer.from(j.base64, 'base64').length}B`).join(', '));
  const expected = {};
  const allPhotos = [
    [0, [0, 2, 3]],
    [1, [1, 2]],
  ];
  for (const [orderIdx, list] of allPhotos) {
    expected['nalog:' + (orderIdx + 1) + '-26'] = list.map((idx) => ({
      hash: createHash('sha256').update(Buffer.from(jpegs[idx].base64, 'base64')).digest('hex'),
      w: jpegs[idx].w, h: jpegs[idx].h, bytes: Buffer.from(jpegs[idx].base64, 'base64').length,
    }));
  }
  const probe = path.join(temp, 'probe.json'), result = path.join(temp, 'result.json');
  const targetScript = await makeScript(temp, `(async()=>{ try { let st=null; for(let i=0;i<600;i++){ if(window.MigrationPage){ st=await fetch('/api/migration/status',{cache:'no-store',headers:{'X-Migration-Token':${JSON.stringify(token)}}}).then(r=>r.json()).catch(()=>null); if(st&&st.pending) break; } await new Promise(r=>setTimeout(r,100)); } if(!st||!st.pending) throw new Error('pending not found'); const sum=await window.MigrationPage.importPending({navigate:false}); const raw=await window.MigrationPage.readRawStores(); const hex=b=>Array.from(new Uint8Array(b)).map(x=>x.toString(16).padStart(2,'0')).join(''); const checks={}; for(const rec of raw.photos){ checks[rec.key]=[]; for(const p of rec.photos){ const b64=String(p.d).split(',')[1]; const bin=atob(b64); const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i); const hash=hex(await crypto.subtle.digest('SHA-256',u)); const img=new Image(); img.src=p.d; await img.decode(); checks[rec.key].push({hash,w:img.naturalWidth,h:img.naturalHeight,bytes:u.length}); } } window.__EKS_TEST_RESULT={ok:true,summary:sum,checks,photoKeys:raw.photos.map(x=>x.key).sort()}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--migration-token', token, '--webview2-probe', probe, '--webview2-test-script', targetScript, '--webview2-test-result', result]);
  const browser = await new BrowserSession({}).launch();
  let childStopped = false;
  t.after(async () => { await browser.close().catch(() => {}); if (!childStopped) await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(probe, 30000);
    const page = browser.page;
    await page.navigate('http://127.0.0.1:8080/ui/migration.html#source=' + token);
    await page.waitFor("window.EkspertizaDB && window.MigrationPage && document.getElementById('btnPrepare')", { timeout: 20000 });
    const jpegList = jpegs.map((j) => ({ d: j.dataUrl, w: j.w, h: j.h }));
    const pres = await page.evaluate(`(async()=>{ await EkspertizaDB.init(); const J=${JSON.stringify(jpegList)}; const orders={'1-26':{broj:'1-26',vreme:'2026-12-24T10:00:00.000Z',f:{f_id_br:'1-26',f_korisnik:'FOTO KUPAC A',f_model:'VARTA FOTO 60',f_telefon:'0600000011',f_d_prijem:'24.12.2026.'}},'2-26':{broj:'2-26',vreme:'2026-12-24T10:01:00.000Z',f:{f_id_br:'2-26',f_korisnik:'FOTO KUPAC B',f_model:'VARTA FOTO 80',f_telefon:'0600000022',f_d_prijem:'24.12.2026.'}}}; const settings={naziv:'FOTO SERVIS',serviseri:'FOTO SERVISER',tema:'light',granice:{}}; const kv=[{key:'nalozi',value:orders},{key:'istorija_ekspertiza',value:[]},{key:'ekspertiza_podesavanja_servisa',value:settings},{key:'potpisi',value:{'FOTO SERVISER':'data:image/png;base64,AAAA'}},{key:'zadnji_br',value:'2'},{key:'zadnji_br_god',value:'26'},{key:'setup_done',value:true}]; const photos=[{key:'nalog:1-26',photos:[{d:J[0].d,w:J[0].w,h:J[0].h},{d:J[2].d,w:J[2].w,h:J[2].h},{d:J[3].d,w:J[3].w,h:J[3].h}],updated:1700000000001},{key:'nalog:2-26',photos:[{d:J[1].d,w:J[1].w,h:J[1].h},{d:J[2].d,w:J[2].w,h:J[2].h}],updated:1700000000002}]; const backups=[{id:'auto-test',createdAt:'2026-12-24T10:02:00.000Z',kind:'auto',snapshot:{format:'ekspertiza-backup',version:5,createdAt:'2026-12-24T10:02:00.000Z',photosIncluded:false,kv:[{key:'ekspertiza_podesavanja_servisa',value:settings}],photos:[]}}]; const db=await new Promise((res,rej)=>{const r=indexedDB.open('ekspertiza-v5',1);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);}); await new Promise((res,rej)=>{const tx=db.transaction(['podaci','fotografije','rezervne_kopije'],'readwrite'); const a=tx.objectStore('podaci'),b=tx.objectStore('fotografije'),c=tx.objectStore('rezervne_kopije'); a.clear();b.clear();c.clear(); kv.forEach(x=>a.put(x)); photos.forEach(x=>b.put(x)); backups.forEach(x=>c.put(x)); tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error);});db.close(); return true; })()`);
    assert.equal(pres, true);
    const sourceSummary = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    assert.equal(sourceSummary.photoRecords, 2);
    assert.equal(sourceSummary.photoItems, 5);
    await uploadPreparedSource(page);
    await waitFile(result, 90000);
    const res = JSON.parse(await fsp.readFile(result, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.summary.digest, sourceSummary.digest);
    assert.equal(res.summary.photoRecords, sourceSummary.photoRecords);
    assert.equal(res.summary.photoItems, sourceSummary.photoItems);
    assert.equal(res.summary.photoBytes, sourceSummary.photoBytes);
    assert.deepEqual(res.photoKeys, ['nalog:1-26', 'nalog:2-26']);
    for (const [key, expList] of Object.entries(expected)) {
      assert.equal(res.checks[key].length, expList.length);
      res.checks[key].forEach((got, i) => {
        assert.equal(got.hash, expList[i].hash, `SHA-256 original bytes mismatch for ${key}[${i}]`);
        assert.equal(got.w, expList[i].w);
        assert.equal(got.h, expList[i].h);
        assert.equal(got.bytes, expList[i].bytes);
      });
    }
    const sourceAfter = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    assert.equal(sourceAfter.digest, sourceSummary.digest);
    await browser.close();
    await killTree(child); childStopped = true;
  } finally {
    await browser.close().catch(() => {});
    if (!childStopped) await killTree(child);
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3.3 migration: large synthetic database (tens of MB), digest/counts/keys preserved, timing and memory measured', { timeout: 300000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-large-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app'); await createApp(app, { version: '5.1.1' });
  const state = path.join(temp, 'state'); const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const token = 'large-' + Date.now();
  const jpegs = await makeJpegs([
    { w: 1600, h: 1200, q: 90, n: 150, seed: 21 },
    { w: 1600, h: 1200, q: 90, n: 160, seed: 22 },
    { w: 1600, h: 1200, q: 88, n: 140, seed: 23 },
  ]);
  const probe = path.join(temp, 'probe.json'), result = path.join(temp, 'result.json');
  const targetScript = await makeScript(temp, `(async()=>{ try { let st=null; for(let i=0;i<2400;i++){ if(window.MigrationPage){ st=await fetch('/api/migration/status',{cache:'no-store',headers:{'X-Migration-Token':${JSON.stringify(token)}}}).then(r=>r.json()).catch(()=>null); if(st&&st.pending) break; } await new Promise(r=>setTimeout(r,100)); } if(!st||!st.pending) throw new Error('pending not found'); const mem0=performance.memory?performance.memory.usedJSHeapSize:null; const t0=performance.now(); const sum=await window.MigrationPage.importPending({navigate:false}); const importMs=performance.now()-t0; const mem1=performance.memory?performance.memory.usedJSHeapSize:null; const raw=await window.MigrationPage.readRawStores(); const sumAfter=await window.MigrationPage.summarize(raw); window.__EKS_TEST_RESULT={ok:true,pendingBytes:st.pendingBytes,importMs,memBefore:mem0,memAfter:mem1,summary:sum,after:sumAfter,rawCounts:{kv:raw.kv.length,photos:raw.photos.length,backups:raw.backups.length}}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--migration-token', token, '--webview2-probe', probe, '--webview2-test-script', targetScript, '--webview2-test-result', result]);
  const browser = await new BrowserSession({}).launch();
  let childStopped = false;
  t.after(async () => { await browser.close().catch(() => {}); if (!childStopped) await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(probe, 30000);
    const page = browser.page;
    const seeded = await openSourcePageAndSeed(page, token, jpegs, { orderCount: 800, historyCount: 1200, photoRecordCount: 64, backupCount: 12, photosPerRecord: 2 });
    assert.equal(seeded.seeded.photos, 64);
    assert.equal(seeded.seeded.photoItems, 128);
    const uploadStart = Date.now();
    await uploadPreparedSource(page);
    await waitFile(result, 180000);
    const totalMs = Date.now() - uploadStart;
    const res = JSON.parse(await fsp.readFile(result, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.ok(res.pendingBytes > 20 * 1024 * 1024, 'payload should be tens of MB, got ' + res.pendingBytes);
    assert.equal(res.summary.digest, seeded.summary.digest);
    for (const k of ['kvEntries', 'orders', 'historySnapshots', 'photoRecords', 'photoItems', 'photoBytes', 'backupRecords']) {
      assert.equal(res.summary[k], seeded.summary[k], 'summary mismatch ' + k);
      assert.equal(res.after[k], seeded.summary[k], 'after import mismatch ' + k);
    }
    assert.equal(res.summary.orders, 800);
    assert.equal(res.summary.historySnapshots, 1200);
    assert.equal(res.summary.photoRecords, 64);
    assert.equal(res.summary.photoItems, 128);
    assert.equal(res.summary.backupRecords, 12);
    assert.ok(res.rawCounts.kv >= 16);
    assert.equal(res.rawCounts.photos, 64);
    assert.equal(res.rawCounts.backups, 12);
    const sourceAfter = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    assert.equal(sourceAfter.digest, seeded.summary.digest);
    const osMem = await processMemoryForTree(child.pid, state).catch(() => null);
    if (t.diagnostic) t.diagnostic(`large migration payload=${res.pendingBytes}B importMs=${Math.round(res.importMs)} totalMs=${totalMs} heapBefore=${res.memBefore} heapAfter=${res.memAfter} osWorkingSet=${osMem}`);
    await browser.close();
    await killTree(child); childStopped = true;
  } finally {
    await browser.close().catch(() => {});
    if (!childStopped) await killTree(child);
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3.3 migration interruption: aborted export/upload and killed target import recover with no duplicates or partial data', { timeout: 300000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-int-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app'); await createApp(app, { version: '5.1.1' });
  const state = path.join(temp, 'state'); const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const token = 'interrupt-' + Date.now();
  const jpegs = await makeJpegs([{ w: 64, h: 48, q: 55, n: 10, seed: 31 }, { w: 64, h: 48, q: 55, n: 10, seed: 32 }]);
  const probe = path.join(temp, 'probe.json'), result = path.join(temp, 'result.json');
  const targetScript = await makeScript(temp, `(async()=>{ try { const orig=EkspertizaDB.importMigrationStores; EkspertizaDB.importMigrationStores=async function(stores){ window.__EKS_TEST_RESULT={phase:'importing',kv:stores.kv.length,photos:stores.photos.length}; await new Promise(r=>setTimeout(r,4000)); return await orig.call(this,stores); }; for(let i=0;i<3000;i++){ const st=await fetch('/api/migration/status',{cache:'no-store',headers:{'X-Migration-Token':${JSON.stringify(token)}}}).then(r=>r.json()).catch(()=>null); if(st&&st.pending) break; await new Promise(r=>setTimeout(r,100)); } await window.MigrationPage.importPending({navigate:false}); window.__EKS_TEST_RESULT={phase:'completed'}; }catch(e){ window.__EKS_TEST_RESULT={phase:'error',error:String(e&&e.stack||e)}; } })()`, 'interrupt-target.js');
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--migration-token', token, '--webview2-probe', probe, '--webview2-test-script', targetScript, '--webview2-test-result', result]);
  const browser = await new BrowserSession({}).launch();
  let childStopped = false;
  t.after(async () => { await browser.close().catch(() => {}); if (!childStopped) await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(probe, 30000);
    // 1) abort upload mid-body (raw socket) -> no pending and no temp
    await partialRawUpload(token, { total: 500000, send: 1000 });
    await new Promise((r) => setTimeout(r, 500));
    const st0 = await getMigrationStatus(token);
    assert.equal(st0.pending, false);
    assert.deepEqual((await fsp.readdir(path.join(state, 'migration'))).filter((f) => f.includes('.tmp-')), []);
    // seed and abort source export by closing/reloading the source page
    const page = browser.page;
    const seeded = await openSourcePageAndSeed(page, token, jpegs, { orderCount: 2500, historyCount: 800, photoRecordCount: 2500, backupCount: 10, photosPerRecord: 2 });
    const sourceSummary = seeded.summary;
    await page.evaluate("document.getElementById('btnPrepare').click()");
    await page.navigate('about:blank');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await getMigrationStatus(token)).pending, false);
    await page.navigate('http://127.0.0.1:8080/ui/migration.html#source=' + token);
    await page.waitFor("window.MigrationPage && document.getElementById('btnPrepare')", { timeout: 20000 });
    const sourceAfterAbort = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    assert.equal(sourceAfterAbort.digest, sourceSummary.digest, 'aborted source export must not touch source DB');
    // valid upload; target starts import and signals via result file before continuing transaction
    await uploadPreparedSource(page);
    await waitFileFast(result, 120000, 10);
    const phase = JSON.parse(await fsp.readFile(result, 'utf8'));
    assert.equal(phase.phase, 'importing', JSON.stringify(phase));
    killTreeFast(child); childStopped = true;
    await waitPortFree(PORT, 5000);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'completed.json')), false);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'pending.json')), true);
    const srcCheck = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    assert.equal(srcCheck.digest, sourceSummary.digest);
    await browser.close();
    // Let the killed launcher/WebView2 process tree release the shared user-data profile before restart.
    await new Promise((r) => setTimeout(r, 1200));
    // restart: detect state, recover (import or verify existing), verify exact equality/no duplicates
    const result2 = path.join(temp, 'result2.json');
    const recoveryScript = await makeScript(temp, `(async()=>{ try { if(!window.MigrationPage) throw new Error('MigrationPage not loaded after interruption'); const rec=await window.MigrationPage.recoverPending({navigate:false}); const raw=await window.MigrationPage.readRawStores(); const sum=await window.MigrationPage.summarize(raw); window.__EKS_TEST_RESULT={ok:true,rec,sum,counts:{kv:raw.kv.length,photos:raw.photos.length,backups:raw.backups.length}}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`, 'interrupt-recovery.js');
    const child2 = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--migration-token', token, '--webview2-test-script', recoveryScript, '--webview2-test-result', result2]);
    t.after(async () => { await killTree(child2); await waitPortFree(PORT, 5000); });
    await waitFile(result2, 150000);
    const rec = JSON.parse(await fsp.readFile(result2, 'utf8'));
    assert.equal(rec.ok, true, JSON.stringify(rec));
    assert.ok(rec.rec.pending === true && ['import', 'verify'].includes(rec.rec.mode), JSON.stringify(rec.rec));
    assert.equal(rec.sum.digest, sourceSummary.digest);
    for (const k of ['kvEntries', 'orders', 'historySnapshots', 'photoRecords', 'photoItems', 'photoBytes', 'backupRecords']) assert.equal(rec.sum[k], sourceSummary[k], 'recovered mismatch ' + k);
    assert.equal(rec.sum.orders, 2500);
    assert.equal(rec.sum.historySnapshots, 800);
    assert.equal(rec.sum.photoRecords, 2500);
    assert.equal(rec.sum.photoItems, 5000);
    assert.equal(rec.counts.photos, 2500);
    assert.equal(rec.counts.backups, 10);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'completed.json')), true);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'pending.json')), false);
    if (t.diagnostic) t.diagnostic('interruption recovery mode=' + rec.rec.mode);
    await killTree(child2);
  } finally {
    await browser.close().catch(() => {});
    if (!childStopped) await killTree(child);
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3.3 migration interruption before completion: kill during final confirmation, restart verifies existing without duplicate import', { timeout: 180000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-final-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app'); await createApp(app, { version: '5.1.1' });
  const state = path.join(temp, 'state'); const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const token = 'final-' + Date.now();
  const jpegs = await makeJpegs([{ w: 800, h: 600, q: 82, n: 80, seed: 41 }, { w: 1600, h: 1200, q: 90, n: 150, seed: 42 }]);
  const probe = path.join(temp, 'probe.json'), result = path.join(temp, 'result.json');
  const targetScript = await makeScript(temp, `(async()=>{ try { const origFetch=window.fetch.bind(window); let held=false; window.fetch=async function(input,init){ const u=String(input); if(!held && u.indexOf('/api/migration/complete')>=0){ held=true; window.__EKS_TEST_RESULT={phase:'finalizing'}; await new Promise(r=>setTimeout(r,15000)); } return origFetch(input,init); }; for(let i=0;i<3000;i++){ const st=await origFetch('/api/migration/status',{cache:'no-store',headers:{'X-Migration-Token':${JSON.stringify(token)}}}).then(r=>r.json()).catch(()=>null); if(st&&st.pending) break; await new Promise(r=>setTimeout(r,100)); } await window.MigrationPage.importPending({navigate:false}); window.__EKS_TEST_RESULT={phase:'completed'}; }catch(e){ window.__EKS_TEST_RESULT={phase:'error',error:String(e&&e.stack||e)}; } })()`, 'final-target.js');
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--migration-token', token, '--webview2-probe', probe, '--webview2-test-script', targetScript, '--webview2-test-result', result]);
  const browser = await new BrowserSession({}).launch();
  let childStopped = false;
  t.after(async () => { await browser.close().catch(() => {}); if (!childStopped) await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(probe, 30000);
    const page = browser.page;
    const seeded = await openSourcePageAndSeed(page, token, jpegs, { orderCount: 30, historyCount: 40, photoRecordCount: 8, backupCount: 3, photosPerRecord: 2 });
    const sourceSummary = seeded.summary;
    await uploadPreparedSource(page);
    await waitFile(result, 120000);
    const phase = JSON.parse(await fsp.readFile(result, 'utf8'));
    assert.equal(phase.phase, 'finalizing', JSON.stringify(phase));
    await killTree(child); childStopped = true; await waitPortFree(PORT, 5000);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'completed.json')), false);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'pending.json')), true);
    const src = await page.evaluate("(async()=>await window.MigrationPage.summarize(await window.MigrationPage.readRawStores()))()");
    assert.equal(src.digest, sourceSummary.digest);
    await browser.close();
    await new Promise((r) => setTimeout(r, 1200));
    const result2 = path.join(temp, 'result2.json');
    const recoveryScript = await makeScript(temp, `(async()=>{ try { if(!window.MigrationPage) throw new Error('MigrationPage not loaded'); const rec=await window.MigrationPage.recoverPending({navigate:false}); const raw=await window.MigrationPage.readRawStores(); const sum=await window.MigrationPage.summarize(raw); window.__EKS_TEST_RESULT={ok:true,rec,sum,counts:{kv:raw.kv.length,photos:raw.photos.length,backups:raw.backups.length}}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`, 'final-recovery.js');
    const child2 = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--migration-token', token, '--webview2-test-script', recoveryScript, '--webview2-test-result', result2]);
    t.after(async () => { await killTree(child2); await waitPortFree(PORT, 5000); });
    await waitFile(result2, 120000);
    const rec = JSON.parse(await fsp.readFile(result2, 'utf8'));
    assert.equal(rec.ok, true, JSON.stringify(rec));
    assert.equal(rec.rec.mode, 'verify', JSON.stringify(rec.rec));
    assert.equal(rec.sum.digest, sourceSummary.digest);
    for (const k of ['kvEntries', 'orders', 'historySnapshots', 'photoRecords', 'photoItems', 'photoBytes', 'backupRecords']) assert.equal(rec.sum[k], sourceSummary[k], 'final recovery mismatch ' + k);
    assert.equal(rec.sum.orders, 30);
    assert.equal(rec.sum.historySnapshots, 40);
    assert.equal(rec.counts.photos, 8);
    assert.equal(rec.counts.backups, 3);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'completed.json')), true);
    assert.equal(fs.existsSync(path.join(state, 'migration', 'pending.json')), false);
    await killTree(child2);
  } finally {
    await browser.close().catch(() => {});
    if (!childStopped) await killTree(child);
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3.3 WebView2: Excel XLSX export downloads a valid workbook', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-wv2-xlsx-');
  t.after(() => clean(temp));
  const app = path.join(temp, 'app'); await createApp(app, { version: '5.1.1' });
  const state = path.join(temp, 'state'); await completedMigration(state);
  const cfg = path.join(temp, 'cfg.json'); await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '' });
  const downloadDir = path.join(temp, 'downloads');
  const script = await makeScript(temp, `(async()=>{ try { for(let i=0;i<300;i++){ if(typeof Nal==='object' && typeof DASH==='object' && typeof XLSX!=='undefined' && typeof saveAs==='function' && document.getElementById('sbCount')) break; await new Promise(r=>setTimeout(r,100)); } newNalog(); document.getElementById('f_korisnik').value='XLSX KUPAC'; document.getElementById('f_model').value='VARTA XLSX 60'; refresh(); await saveNalog(); try{document.getElementById('dOrder').close();}catch(e){} await EkspertizaDB.flush(); renderDash(); const rows=(DASH.rows||[]).length; exportExcel(); await new Promise(r=>setTimeout(r,500)); window.__EKS_TEST_RESULT={ok:true,rows,hasXlsx:typeof XLSX!=='undefined'}; }catch(e){ window.__EKS_TEST_RESULT={ok:false,error:String(e&&e.stack||e)}; } })()`);
  const result = path.join(temp, 'result.json');
  const child = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--no-desktop-shortcut', '--no-startup-update', '--webview2-test-script', script, '--webview2-test-result', result, '--webview2-download-dir', downloadDir]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  try {
    await waitFile(result, 60000);
    const res = JSON.parse(await fsp.readFile(result, 'utf8'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.hasXlsx, true);
    assert.ok(res.rows >= 1);
    let xlsxFile = null;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const files = fs.existsSync(downloadDir) ? await fsp.readdir(downloadDir) : [];
      const f = files.find((x) => /\.xlsx$/i.test(x));
      if (f) { xlsxFile = path.join(downloadDir, f); break; }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(xlsxFile, 'Excel XLSX download created');
    const xlsxBuf = await fsp.readFile(xlsxFile);
    assert.ok(xlsxBuf.length > 1000 && xlsxBuf[0] === 0x50 && xlsxBuf[1] === 0x4b, 'valid XLSX ZIP bytes downloaded');
  } finally { await killTree(child); await waitPortFree(PORT, 5000); }
});
}
