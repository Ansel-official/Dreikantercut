/**
 * 零依赖静态服务器（开发 / 桌面端同源）。
 *   node tools/serve.mjs [port]
 * 特性：Range 请求（视频拖动）、no-store、/plugins 指向工程根目录。
 */
import http from 'node:http';
import { createReadStream, promises as fsp } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(__dirname, '..');
const APP = path.join(PROJECT, 'app');
const SHOTS = path.join(PROJECT, 'shots');
const port = Number(process.argv[2] || process.env.PORT || 4331);
const host = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function resolveTarget(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  if (p === '/' || p === '') p = '/index.html';
  let base = APP;
  if (p.startsWith('/plugins/')) { base = PROJECT; p = p.slice(1); }
  else if (p.startsWith('/shots/')) { base = PROJECT; p = p.slice(1); }
  else if (p.startsWith('/docs/')) { base = PROJECT; p = p.slice(1); }
  const full = path.normalize(path.join(base, p));
  const roots = [APP, path.join(PROJECT, 'plugins'), SHOTS, path.join(PROJECT, 'docs')];
  if (!roots.some((r) => full === r || full.startsWith(r + path.sep))) return null;
  return full;
}

const server = http.createServer(async (req, res) => {
  try {
    const full = resolveTarget(req.url || '/');
    if (!full) { res.writeHead(403).end('forbidden'); return; }
    let stat;
    try { stat = await fsp.stat(full); } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + req.url); return; }
    if (stat.isDirectory()) { res.writeHead(302, { Location: path.posix.join(req.url || '/', 'index.html') }).end(); return; }
    const ext = path.extname(full).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const range = req.headers.range;
    if (range && /^bytes=/.test(range)) {
      const [s, e] = range.replace('bytes=', '').split('-');
      const start = s ? parseInt(s, 10) : 0;
      const end = e ? parseInt(e, 10) : stat.size - 1;
      if (start >= stat.size) { res.writeHead(416).end(); return; }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      });
      createReadStream(full, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    });
    createReadStream(full).pipe(res);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain' }).end(String(e));
  }
});

server.listen(port, host, () => {
  console.log(`DreikanterCut dev server → http://${host}:${port}/`);
});
