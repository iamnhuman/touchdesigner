import { createServer } from 'node:http';
import { realpathSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.vert': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.glsl': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.bin': 'application/octet-stream',
};

function route(url, root, assets) {
  const path = decodeURIComponent(url.split('?', 1)[0]);
  if (path === '/' || path === '/index.html') return join(root, 'index.html');
  if (!path.startsWith('/') || /[\\\0:]/.test(path)) return;
  const [prefix, ...parts] = path.slice(1).split('/');
  if (prefix !== 'src' && prefix !== 'assets') return;
  if (!parts.length || parts.some(part => !part || part.startsWith('.'))) return;
  return join(root, prefix === 'src' ? 'src' : assets, ...parts);
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  if (start <= end) return { start, end };
}

function fresh(headers, etag, modified) {
  const tags = headers['if-none-match'];
  if (tags !== undefined) {
    return tags.split(',').some(t => t.trim() === '*' || t.trim().replace(/^W\//, '') === etag);
  }
  return Date.parse(headers['if-modified-since']) >= Date.parse(modified);
}

export function createAppServer(directory = import.meta.dirname, built = false) {
  const root = realpathSync(built ? join(directory, 'dist') : directory);
  return createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    }
    let file;
    try {
      const path = route(req.url, root, built ? 'assets' : 'public');
      // Reject symlinks, including a symlink anywhere in the parent chain.
      if (!path || await realpath(path) !== path) return res.writeHead(404).end();
      file = await open(path, 'r');
      const info = await file.stat();
      if (!info.isFile()) return res.writeHead(404).end();

      const { size } = info;
      const etag = `"${info.ino}-${info.mtimeMs}-${size}"`;
      const modified = info.mtime.toUTCString();
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('ETag', etag);
      res.setHeader('Last-Modified', modified);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (fresh(req.headers, etag, modified)) return res.writeHead(304).end();

      const ext = extname(path).toLowerCase();
      const media = ext === '.mp3' || ext === '.mp4';
      if (media) res.setHeader('Accept-Ranges', 'bytes');
      const validator = req.headers['if-range'];
      let range;
      if (media && req.headers.range && (!validator || validator === etag || validator === modified)) {
        range = byteRange(req.headers.range, size);
        if (!range) return res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
      }
      if (path.endsWith('.bin.gz')) res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Type', types[ext] ?? 'application/octet-stream');
      res.setHeader('Content-Length', range ? range.end - range.start + 1 : size);
      res.writeHead(range ? 206 : 200);
      if (req.method === 'HEAD') return res.end();
      await pipeline(file.createReadStream(range), res);
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (error instanceof URIError) return res.writeHead(400).end();
      if (['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'].includes(error.code)) return res.writeHead(404).end();
      res.writeHead(500).end();
    } finally {
      await file?.close();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const server = createAppServer(import.meta.dirname, process.argv[2] === 'dist');
  server.listen(Number(process.env.PORT ?? 5180), '127.0.0.1', () => {
    console.log(`http://127.0.0.1:${server.address().port}/`);
  });
}
