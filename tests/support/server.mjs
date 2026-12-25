// Minimal dependency-free static file server for Phase 0 tests and benchmarks.
// It is intentionally separate from production code (x.bat uses Python's http.server).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(HERE, '..', '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function safeResolve(root, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  const rel = decoded.replace(/^\/+/, '');
  const abs = path.resolve(root, rel);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (abs !== root && !abs.startsWith(rootWithSep)) return null;
  return abs;
}

/**
 * Start a static server rooted at the project root by default.
 * @param {{root?: string, port?: number, host?: string, quiet?: boolean}} opts
 */
export async function startServer(opts = {}) {
  const root = path.resolve(opts.root || PROJECT_ROOT);
  const host = opts.host || '127.0.0.1';
  const quiet = !!opts.quiet;
  const server = http.createServer(async (req, res) => {
    try {
      if (typeof opts.onRequest === 'function' && await opts.onRequest(req, res)) return;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        return res.end('Method Not Allowed');
      }
      const u = new URL(req.url, `http://${host}`);
      let filePath = safeResolve(root, u.pathname);
      if (!filePath) { res.writeHead(403); return res.end('Forbidden'); }
      let st;
      try { st = await fsp.stat(filePath); } catch { st = null; }
      if (st && st.isDirectory()) {
        const idx = path.join(filePath, 'index.html');
        try { const si = await fsp.stat(idx); if (si.isFile()) { filePath = idx; st = si; } else { st = null; } } catch { st = null; }
      }
      if (!st || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Last-Modified': st.mtime.toUTCString(),
        'Cache-Control': 'no-cache',
      };
      // Emulate conditional GET closely enough for local benchmarking.
      const ims = req.headers['if-modified-since'];
      if (ims) {
        const t = Date.parse(ims);
        if (Number.isFinite(t) && Math.floor(st.mtimeMs / 1000) <= Math.floor(t / 1000)) {
          res.writeHead(304, { 'Last-Modified': headers['Last-Modified'], 'Cache-Control': 'no-cache' });
          return res.end();
        }
      }
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => { try { res.destroy(); } catch {} });
      stream.pipe(res);
      if (!quiet) console.log(`[static] ${req.method} ${u.pathname} -> ${res.statusCode}`);
    } catch (e) {
      try { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Server error: ' + e.message); } catch {}
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, host, resolve);
  });
  const addr = server.address();
  const port = addr.port;
  const origin = `http://${host}:${port}`;
  return {
    root, host, port, origin, server,
    url(p = '/') { return origin + (p.startsWith('/') ? p : '/' + p); },
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
      // Node 18+ keeps idle keep-alive sockets briefly; closeAllConnections prevents hangs.
      try { server.closeAllConnections?.(); } catch {}
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8099);
  const s = await startServer({ port });
  console.log(`Phase 0 test server: ${s.origin} (root ${s.root})`);
  console.log(`Benchmark page: ${s.url('/tests/bench/benchmark.html')}`);
}
