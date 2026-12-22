// Serves the repository root for the browser tests: node video/tests/serve.mjs [port]
import http from 'http';
import fs from 'fs';
import path from 'path';
const root = path.resolve(import.meta.dirname, '../..'),
  T = {
    html: 'text/html',
    js: 'text/javascript',
    mjs: 'text/javascript',
    css: 'text/css',
    json: 'application/json',
    wasm: 'application/wasm',
    mp4: 'video/mp4',
    mp3: 'audio/mpeg',
    woff2: 'font/woff2',
    png: 'image/png',
    jpg: 'image/jpeg',
    svg: 'image/svg+xml',
  };
http
  .createServer((q, r) => {
    let p = path.normalize(decodeURIComponent(q.url.split('?')[0]));
    if (p.endsWith('/')) p += 'index.html';
    fs.readFile(root + p, (e, d) => {
      r.writeHead(e ? 404 : 200, {
        'content-type': T[p.split('.').pop()] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      r.end(e ? '' : d);
    });
  })
  .listen(+process.argv[2] || 8123);
