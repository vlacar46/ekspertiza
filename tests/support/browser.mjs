// Tiny Chrome DevTools Protocol client using only Node built-ins (global WebSocket, fetch).
// No Playwright/Puppeteer dependency.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const CANDIDATES = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean);

export function findBrowser() {
  for (const p of CANDIDATES) {
    try { if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch {}
  }
  throw new Error('No Chromium-based browser found. Set BROWSER_PATH to msedge/chrome/chromium.');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CdpConnection {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message || 'CDP error'}${msg.error.data ? ' :: ' + msg.error.data : ''}`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        const arr = this.listeners.get(msg.method) || [];
        for (const fn of arr) { try { fn(msg.params || {}); } catch (e) { console.error('[cdp listener]', e); } }
      }
    });
    ws.addEventListener('close', () => {
      for (const [, p] of this.pending) p.reject(new Error('CDP connection closed'));
      this.pending.clear();
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.ws.send(JSON.stringify({ id, method, params })); }
      catch (e) { this.pending.delete(id); reject(e); }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
    return () => {
      const arr = this.listeners.get(method) || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    };
  }
}

class PageSession {
  constructor(conn, targetInfo) {
    this.conn = conn;
    this.target = targetInfo;
    this.dialogs = [];
    this.dialogHandler = null;
    this.consoleMessages = [];
    this.exceptions = [];
    const offDialog = conn.on('Page.javascriptDialogOpening', async (ev) => {
      const rec = { type: ev.type, message: ev.message, defaultPrompt: ev.defaultPrompt, url: ev.url };
      this.dialogs.push(rec);
      let accept = true, promptText = undefined;
      try {
        if (this.dialogHandler) {
          const r = await this.dialogHandler(rec);
          if (r && typeof r === 'object') { accept = r.accept !== false; promptText = r.promptText; }
          else if (typeof r === 'boolean') accept = r;
        }
      } catch (e) { console.error('[dialog handler]', e); }
      try { await conn.send('Page.handleJavaScriptDialog', { accept, ...(promptText !== undefined ? { promptText } : {}) }); } catch {}
    });
    const offConsole = conn.on('Runtime.consoleAPICalled', (ev) => {
      if (this.consoleMessages.length > 500) this.consoleMessages.shift();
      this.consoleMessages.push({ type: ev.type, text: (ev.args || []).map((a) => a.value ?? a.description ?? '').join(' ') });
    });
    const offExc = conn.on('Runtime.exceptionThrown', (ev) => {
      if (this.exceptions.length > 200) this.exceptions.shift();
      const d = ev.exceptionDetails || {};
      this.exceptions.push({ text: d.text, url: d.url, line: d.lineNumber, description: d.exception?.description || '' });
    });
    this._listeners = { offDialog, offConsole, offExc };
  }
  async evaluate(expression, opts = {}) {
    const res = await this.conn.send('Runtime.evaluate', {
      expression,
      awaitPromise: opts.awaitPromise !== false,
      returnByValue: opts.returnByValue !== false,
      userGesture: opts.userGesture !== false,
      ...(opts.contextId ? { contextId: opts.contextId } : {}),
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      const desc = d.exception?.description || d.exception?.value || d.text || 'evaluation failed';
      const err = new Error(`Page evaluation failed: ${desc}\nExpression: ${String(expression).slice(0, 500)}`);
      err.exceptionDetails = d;
      throw err;
    }
    return res.result?.value;
  }
  async waitFor(expression, opts = {}) {
    const timeout = opts.timeout ?? 30000;
    const interval = opts.interval ?? 50;
    const t0 = Date.now();
    let lastErr = null;
    while (Date.now() - t0 < timeout) {
      try {
        const v = await this.evaluate(expression, { returnByValue: true, awaitPromise: true });
        if (v) return v;
      } catch (e) { lastErr = e; }
      await sleep(interval);
    }
    throw new Error(`waitFor timeout after ${timeout}ms: ${expression}${lastErr ? ' :: ' + lastErr.message : ''}`);
  }
  async navigate(url, { timeout = 30000, settleMs = 0 } = {}) {
    const loaded = new Promise((resolve) => {
      const off = this.conn.on('Page.loadEventFired', () => { off(); resolve(true); });
      setTimeout(() => { off(); resolve(false); }, timeout);
    });
    await this.conn.send('Page.navigate', { url });
    await loaded;
    if (settleMs) await sleep(settleMs);
  }
  async reload({ timeout = 30000 } = {}) {
    const loaded = new Promise((resolve) => {
      const off = this.conn.on('Page.loadEventFired', () => { off(); resolve(true); });
      setTimeout(() => { off(); resolve(false); }, timeout);
    });
    await this.conn.send('Page.reload', { ignoreCache: false });
    await loaded;
  }
  async clearOrigin(origin) {
    await this.conn.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
  }
  async printToPDF(opts = {}) {
    const r = await this.conn.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, ...opts });
    return Buffer.from(r.data, 'base64');
  }
  async setCacheDisabled(disabled) {
    try { await this.conn.send('Network.enable'); await this.conn.send('Network.setCacheDisabled', { cacheDisabled: !!disabled }); return true; }
    catch { return false; }
  }
  async clearBrowserCache() {
    try { await this.conn.send('Network.clearBrowserCache'); return true; } catch { return false; }
  }
  /** Make Date.now()/new Date() deterministic in documents loaded from now on. */
  async freezeTime(iso) {
    const source = `(() => {
      const FIXED = Date.parse(${JSON.stringify(iso)});
      const NativeDate = Date;
      class FixedDate extends NativeDate {
        constructor(...args) { if (args.length === 0) super(FIXED); else super(...args); }
        static now() { return FIXED; }
      }
      FixedDate.parse = NativeDate.parse;
      FixedDate.UTC = NativeDate.UTC;
      window.Date = FixedDate;
    })();`;
    return this.conn.send('Page.addScriptToEvaluateOnNewDocument', { source });
  }
  async setTimezone(timezoneId) {
    try { await this.conn.send('Emulation.setTimezoneOverride', { timezoneId }); return true; } catch { return false; }
  }
  /** Register a script that runs in every new document before page scripts (CDP Page.addScriptToEvaluateOnNewDocument). */
  async addInitScript(source) {
    return this.conn.send('Page.addScriptToEvaluateOnNewDocument', { source });
  }
  async setDownloadDir(dir) {
    const abs = path.resolve(dir);
    await fsp.mkdir(abs, { recursive: true });
    // Chromium requires a native absolute path; eventsEnabled lets downloads finish even without a visible UI.
    try { await this.conn.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: abs, eventsEnabled: true }); }
    catch { await this.conn.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: abs }); }
    return abs;
  }
  /**
   * Runs trigger(), then waits for the next completed browser download.
   * Uses CDP Browser.downloadProgress events because Chromium silently overwrites a same-named
   * file in the download directory (so polling for a new filename is unreliable).
   */
  async waitForDownload(trigger, { dir, timeout = 20000, settle = 120 } = {}) {
    let offProgress = null, offBegin = null;
    let timer = null;
    const meta = new Map();
    const done = new Promise((resolve, reject) => {
      timer = setTimeout(() => { reject(new Error(`No completed download within ${timeout}ms (dir ${dir})`)); }, timeout);
      offBegin = this.conn.on('Browser.downloadWillBegin', (e) => { meta.set(e.guid, e); });
      offProgress = this.conn.on('Browser.downloadProgress', (e) => {
        if (e.state === 'completed') {
          const m = meta.get(e.guid) || {};
          resolve({ guid: e.guid, filePath: e.filePath, suggestedFilename: m.suggestedFilename || '', url: m.url || '', totalBytes: e.totalBytes });
        } else if (e.state === 'canceled') {
          reject(new Error(`Download canceled: ${(meta.get(e.guid) || {}).suggestedFilename || e.guid}`));
        }
      });
    });
    let triggerResult;
    try {
      triggerResult = await trigger();
    } catch (e) {
      clearTimeout(timer); offBegin?.(); offProgress?.();
      throw e;
    }
    let ev;
    try { ev = await done; }
    finally { clearTimeout(timer); offBegin?.(); offProgress?.(); }
    if (!ev.filePath) throw new Error(`Download completed without a file path: ${ev.suggestedFilename}`);
    if (settle) await sleep(settle);
    await fsp.access(ev.filePath);
    return { path: ev.filePath, filename: ev.suggestedFilename || path.basename(ev.filePath), triggerResult };
  }
  async close() {
    try { this._listeners.offDialog?.(); this._listeners.offConsole?.(); this._listeners.offExc?.(); } catch {}
  }
}

export class BrowserSession {
  /**
   * @param {{browserPath?: string, headless?: boolean, extraArgs?: string[], env?: object}} opts
   */
  constructor(opts = {}) {
    this.opts = opts;
    this.browserPath = opts.browserPath || findBrowser();
    this.process = null;
    this.userDataDir = null;
    this.port = null;
    this.conn = null;
    this.version = null;
    this.page = null;
    this._stderr = '';
  }

  async launch() {
    this.userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ekspertiza-p0-browser-'));
    this.port = await freePort();
    const args = [
      this.opts.headless === false ? '--start-maximized' : '--headless=new',
      `--remote-debugging-port=${this.port}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${this.userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-extensions',
      '--disable-features=Translate,MediaRouter,OptimizationHints,msEdgeTranslate,msEdgeSidebarV2',
      '--metrics-recording-only',
      '--mute-audio',
      '--window-size=1366,900',
      '--force-device-scale-factor=1',
      '--enable-precise-memory-info',
      '--js-flags=--expose-gc',
      '--disable-popup-blocking',
      ...(this.opts.extraArgs || []),
      'about:blank',
    ];
    this.launchArgs = args.slice();
    this.process = spawn(this.browserPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: false });
    this.process.stderr?.on('data', (d) => {
      this._stderr += d.toString();
      if (this._stderr.length > 20000) this._stderr = this._stderr.slice(-10000);
    });
    this.process.once('exit', () => { /* closed */ });
    const deadline = Date.now() + 30000;
    let target = null;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`http://127.0.0.1:${this.port}/json/list`);
        const list = await r.json();
        target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (target) break;
      } catch {}
      await sleep(100);
    }
    if (!target) throw new Error(`Browser did not expose a page target on port ${this.port}. stderr tail: ${this._stderr.slice(-2000)}`);
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('CDP websocket open timeout')), 15000);
      ws.addEventListener('open', () => { clearTimeout(to); resolve(); }, { once: true });
      ws.addEventListener('error', (e) => { clearTimeout(to); reject(new Error('CDP websocket error: ' + (e.message || 'unknown'))); }, { once: true });
    });
    this.conn = new CdpConnection(ws);
    this.page = new PageSession(this.conn, target);
    await this.conn.send('Page.enable');
    await this.conn.send('Runtime.enable');
    try { await this.conn.send('Log.enable'); } catch {}
    try {
      const v = await this.conn.send('Browser.getVersion');
      this.version = { product: v.product, revision: v.revision, userAgent: v.userAgent, jsVersion: v.jsVersion, protocolVersion: v.protocolVersion };
    } catch { this.version = null; }
    return this;
  }

  async newPage() {
    // For this phase one active page per browser process is enough, and keeps state isolated.
    if (!this.page) throw new Error('BrowserSession not launched');
    return this.page;
  }

  async close() {
    try { await this.page?.close(); } catch {}
    try { await Promise.race([this.conn?.send('Browser.close'), sleep(1500)]); } catch {}
    try { this.conn?.ws?.close(); } catch {}
    const proc = this.process;
    if (proc && proc.exitCode === null) {
      await Promise.race([new Promise((resolve) => proc.once('exit', resolve)), sleep(2000)]);
      if (proc.exitCode === null) { try { proc.kill(); } catch {} }
      await Promise.race([new Promise((resolve) => proc.once('exit', resolve)), sleep(1500)]);
    }
    if (this.userDataDir) {
      for (let i = 0; i < 5; i++) {
        try { await fsp.rm(this.userDataDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }); break; }
        catch { await sleep(300); }
      }
    }
  }
}

export async function withBrowser(opts, fn) {
  const b = await new BrowserSession(opts).launch();
  try { return await fn(b); } finally { await b.close(); }
}

export { sleep };
