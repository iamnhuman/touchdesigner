import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {FieldStream, COUNT, LIGHT_BYTES, FLOW_BYTES} from '../src/data.js';
import {createAppServer} from '../server.mjs';

test('real particle chunks stream over HTTP, including interrupted seek and last-to-first wrap', async t => {
  const server = createAppServer();
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:'+server.address().port;
  const fetchOriginal = globalThis.fetch;
  let requests = 0;
  t.mock.method(globalThis, 'fetch', (resource,options) => {
    assert.ok(!resource.endsWith('.mp4'));
    requests++;
    return fetchOriginal(new URL(resource,base),options);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const stream = new FieldStream();
  function waitFor(ids) {
    return new Promise((resolve,reject) => {
      const timer = setTimeout(()=>reject(Error('stream timeout')), 10000);
      stream.onerror = err => { clearTimeout(timer); reject(err); };
      stream.ondata = () => {
        if (ids.every(id=>stream.get(id))) {
          clearTimeout(timer);
          resolve();
        }
      };
      stream.ondata();
    });
  }
  stream.prefetch(0);
  await Promise.all([waitFor([0,1,15]),stream.loadFlow()]);
  assert.equal(stream.get(0).light.length,LIGHT_BYTES);
  assert.equal(stream.get(0).grains.length,46282);
  assert.equal(stream.flow(0).byteLength,FLOW_BYTES);
  assert.ok(stream.flow(COUNT-1).every(v => v===128));
  stream.prefetch(741);
  stream.prefetch(COUNT-1);
  await waitFor([COUNT-1,0,15,30]);
  assert.equal(stream.get(COUNT-1).id, COUNT-1);
  stream.prefetch(0);
  await waitFor([0,15,30,45]);
  assert.ok(requests<16);
});
