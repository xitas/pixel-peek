'use strict';
/*
 * Minimal static file server for browser tests (no dependencies).
 * Serves the repository root under /pixel-peek/ to mirror GitHub Pages,
 * so tests catch absolute or wrongly cased paths.
 *   node tools/serve.js [port]
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PREFIX = '/pixel-peek/';
const PORT = Number(process.argv[2] || process.env.PORT || 4173);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

/** Resolve a URL path to a file, matching case exactly like GitHub Pages does. */
function resolveExact(rel) {
  let current = ROOT;
  for (const part of rel.split('/').filter(Boolean)) {
    if (part === '..' || part.startsWith('.')) return null;
    let entries;
    try {
      entries = fs.readdirSync(current);
    } catch (err) {
      return null;
    }
    if (!entries.includes(part)) return null;
    current = path.join(current, part);
  }
  return current;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname === '/pixel-peek') {
    res.writeHead(302, { Location: PREFIX });
    res.end();
    return;
  }
  if (!url.pathname.startsWith(PREFIX)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  let rel = decodeURIComponent(url.pathname.slice(PREFIX.length));
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = resolveExact(rel);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Serving ${ROOT} at http://127.0.0.1:${PORT}${PREFIX}`);
});
