import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { createAppServer } from '../server.mjs';

async function fixture(t, built = false) {
  const directory = await mkdtemp(join(tmpdir(), 'darkstar-http-'));
  const root = built ? join(directory, 'dist') : directory;
  const assets = join(root, built ? 'assets' : 'public');
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(assets);
  await writeFile(join(root, 'index.html'), built ? 'build' : 'dev');
  await writeFile(join(root, 'secret.txt'), 'private');
  await symlink(join(root, 'secret.txt'), join(assets, 'link.bin'));
  await symlink(root, join(root, 'src', 'linked'));
  for (const ext of ['js', 'css', 'frag', 'vert', 'glsl']) {
    await writeFile(join(root, 'src', 'scene.' + ext), ext);
  }
  await writeFile(join(assets, 'flow.bin.gz'), gzipSync('uncompressed'));
  for (const ext of ['mp3', 'mp4', 'bin']) {
    await writeFile(join(assets, 'test.' + ext), '0123456789');
  }
  const server = createAppServer(directory, built);
  t.after(async () => {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
}

for (const built of [false, true]) {
  test(`serves the ${built ? 'dist' : 'development'} tree at the same URLs`, async t => {
    const get = await fixture(t, built);
    for (const path of ['/', '/index.html?mode=test']) {
      const page = await get(path);
      assert.equal(page.status, 200);
      assert.match(page.headers.get('content-type'), /^text\/html/);
      assert.equal(await page.text(), built ? 'build' : 'dev');
    }
    for (const [file, mime] of Object.entries({
      'src/scene.js': 'text/javascript',
      'src/scene.css': 'text/css',
      'src/scene.frag': 'text/plain',
      'src/scene.vert': 'text/plain',
      'src/scene.glsl': 'text/plain',
      'assets/test.mp4': 'video/mp4',
      'assets/test.mp3': 'audio/mpeg',
      'assets/test.bin': 'application/octet-stream',
    })) {
      const head = await get('/' + file, { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get('content-type').split(';')[0], mime);
      assert.ok(Number(head.headers.get('content-length')) > 0);
      assert.equal(await head.text(), '');
    }
    const compressed = await get('/assets/flow.bin.gz');
    assert.equal(compressed.headers.get('content-encoding'), 'gzip');
    assert.equal(compressed.headers.get('content-type'), 'application/octet-stream');
    assert.equal(await compressed.text(), 'uncompressed');
  });
}

test('revalidates with ETag or Last-Modified, giving ETag precedence', async t => {
  const get = await fixture(t);
  const path = '/assets/test.bin';
  const head = await get(path, { method: 'HEAD' });
  const etag = head.headers.get('etag');
  const modified = head.headers.get('last-modified');
  assert.ok(etag && modified);
  assert.equal(head.headers.get('cache-control'), 'no-cache');
  for (const headers of [{ 'If-None-Match': `"other", W/${etag}` }, { 'If-Modified-Since': modified }]) {
    const response = await get(path, { headers });
    assert.equal(response.status, 304);
    assert.equal(await response.text(), '');
  }
  const changed = await get(path, { headers: { 'If-None-Match': '"old"', 'If-Modified-Since': modified } });
  assert.equal(changed.status, 200);
  assert.equal(await changed.text(), '0123456789');
});

test('serves bounded, open, suffix and unsatisfiable ranges for both media formats', async t => {
  const get = await fixture(t);
  for (const ext of ['mp4', 'mp3']) {
    const path = '/assets/test.' + ext;
    for (const [range, expected, contentRange] of [
      ['0-0', '0', '0-0'], ['2-5', '2345', '2-5'], ['7-', '789', '7-9'],
      ['-4', '6789', '6-9'], ['8-100', '89', '8-9'],
    ]) {
      const response = await get(path, { headers: { Range: 'bytes=' + range } });
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('accept-ranges'), 'bytes');
      assert.equal(response.headers.get('content-range'), 'bytes ' + contentRange + '/10');
      assert.equal(Number(response.headers.get('content-length')), expected.length);
      assert.equal(await response.text(), expected);
    }
    for (const range of ['10-', '8-2', '-0']) {
      const bad = await get(path, { headers: { Range: 'bytes=' + range } });
      assert.equal(bad.status, 416);
      assert.equal(bad.headers.get('content-range'), 'bytes */10');
    }
    const stale = await get(path, { headers: { Range: 'bytes=3-5', 'If-Range': '"old"' } });
    assert.equal(stale.status, 200);
    assert.equal(await stale.text(), '0123456789');
  }
});

test('blocks other files, symlinks, encoded traversal and unsupported methods', async t => {
  const get = await fixture(t);
  for (const path of ['/secret.txt', '/assets/', '/public/test.mp4', '/assets/link.bin',
    '/src/linked/secret.txt', '/assets/%2e%2e%2fsecret.txt', '/src/..%5csecret.txt', '/src/file%00.js']) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get('/src/%xx')).status, 400);
  assert.equal((await get('/', { method: 'POST' })).status, 405);
});
