import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveObjectURL } from 'node:buffer';
import { createContext, runInContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { COUNT, PACK } from '../src/data.js';

const read = (path, encoding) => readFileSync(new URL(path,import.meta.url),encoding);
const text = path => read(path,'utf8');

test('all offline packets and motion data match the HTTP originals', () => {
  function decode(name) {
    const script = text('../dist/offline/' + name + '.js');
    const prefix = 'document.currentScript.receive?.("';
    assert.ok(script.startsWith(prefix) && script.endsWith('");\n'));
    return Buffer.from(script.slice(prefix.length,-4),'base64');
  }
  assert.ok(gunzipSync(decode('flow.bin')).equals(read('../public/flow.bin')));
  for (let i=0; i<Math.ceil(COUNT/PACK); i++) {
    const name = 'cloud/' + i + '.bin.gz';
    assert.ok(decode(name).equals(read('../public/' + name)), name);
  }
});

// Exercise the disk entry points without a browser. Stub the media decoder
// and GL API, but run the actual loading, decompression and drawing code.
for (const path of ['../index.html','../dist/index.html','https://iamnhuman.github.io/touchdesigner/', 'inline']) {
  test(path + ' reaches both draw calls using local resources only', async () => {
    const inline = path === 'inline';
    const entry = new URL(inline ? '../index.html' : path, import.meta.url);
    const requests = new Set();
    function mirror(address) {
      const url = new URL(address, entry);
      if (entry.protocol === 'file:') {
        assert.equal(url.protocol,'file:');
        return url;
      }
      assert.ok(url.href.startsWith(entry.href), 'Outside the Pages path: ' + url.href);
      const resource = url.pathname.slice(entry.pathname.length) || 'index.html';
      requests.add(resource);
      return new URL('../' + resource,import.meta.url);
    }
    const html = text(mirror(entry));
    const [, boot, bundle] = html.match(/<script defer src="([^"]+)" data-local="([^"]+)"/);
    assert.ok(read(mirror(html.match(/rel="stylesheet" href="([^"]+)"/)[1])).length);
    const draws = [], shaders = [], media = [], elements = new Map(), uniforms = {};
    const particlePasses = [];
    const actions = new Map();
    const noop = () => {};
    const gl = new Proxy({
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      checkFramebufferStatus: () => 0x8cd5,
      getExtension: () => true,
      getUniformLocation: (_,name) => name,
      uniform1f: (name,value) => uniforms[name] = value,
      getShaderParameter: () => true,
      getProgramParameter: () => true,
      shaderSource: (_,source) => shaders.push(source),
      drawArrays: (_,first,count) => draws.push(count),
      drawArraysInstanced: (_,first,count,instances) => particlePasses.push([count,instances]),
    }, {get:(target,k) => target[k] ?? noop});
    function node(id) {
      const attrs = new Map();
      if (id === 'live') attrs.set('aria-pressed', html.match(/id="live" aria-pressed="([^"]+)"/)[1]);
      return {
        addEventListener:(type,listener)=>actions.set(id+'-'+type,listener),
        setAttribute:(key,value)=>attrs.set(key,value), getAttribute:key=>attrs.get(key), remove:noop,
        parentNode:{addEventListener:noop}, classList:{toggle:noop,remove:noop},
        readyState:2, currentTime:0, disabled:true, hidden:true, pause:noop,
        getContext:kind=>kind==='webgl2'?gl:{clearRect:noop,drawImage:movie=>{if(id==='reference') media.push(movie.src);}},
      };
    }
    const document = {
      addEventListener:noop, body:node(), querySelector:node, createElement:node,
      getElementById(id) {
        if (inline && id.startsWith('data-')) {
          const name = id.slice(5);
          return {textContent:read('../public/' + name, 'base64'),remove:noop};
        }
        if (!elements.has(id)) elements.set(id,node(id));
        return elements.get(id);
      },
      head:{append(script) {
        const url = new URL(script.src,entry);
        script.src = url.href;
        const before = document.currentScript;
        document.currentScript = script;
        runInContext(text(mirror(url)),ctx);
        script.onload?.();
        document.currentScript = before;
      }}
    };
    const ctx = createContext({
      document, window:{addEventListener:noop}, innerWidth:1200, innerHeight:850, location:entry, URL, URLSearchParams, AbortController, Blob,
      Response, DecompressionStream, Uint8Array, atob, console, performance, setTimeout, clearTimeout,
      requestAnimationFrame:fn=>setImmediate(()=>fn(performance.now())),
    });
    if (inline) {
      document.currentScript = {src:''};
      runInContext(text('../offline/app.js'),ctx);
    } else {
      document.head.append({src:boot,dataset:{local:bundle}});
    }
    for(let i=0; i<100 && !media.length; i++) await new Promise(resolve=>setTimeout(resolve,10));
    const status = document.getElementById('error');
    assert.ok(status.hidden,status.textContent);
    assert.equal(document.getElementById('play').disabled,false);
    assert.deepEqual(draws.slice(0,3),[57600,46282,3]);
    assert.equal(shaders.length,4);
    for (const source of shaders) assert.match(source,/^#version 300 es/);
    const videoBytes = inline ? Buffer.from(await resolveObjectURL(media[0]).arrayBuffer()) : read(mirror(media[0]));
    assert.ok(videoBytes.equals(read('../public/reference.mp4')));
    if (inline) URL.revokeObjectURL(media[0]);
    if (entry.protocol === 'https:') {
      for (const asset of ['offline/app.js','offline/cloud/2.bin.gz.js','offline/flow.bin.js','public/reference.mp4']) {
        assert.ok(requests.has(asset),asset);
      }
    }
    assert.equal(uniforms.uReactive,1);
    assert.equal(uniforms.uScale,1);
    assert.deepEqual(particlePasses,[]);
    assert.doesNotMatch(html,/<(?:audio|video)[^>]*\bloop\b/);
    actions.get('hd-click')();
    actions.get('zoom-click')();
    actions.get('live-click')();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(uniforms.uScale,2);
    assert.deepEqual(particlePasses.slice(0,2),[[57600,8],[46282,5]]);
    assert.equal(uniforms.uZoom,1.5);
    assert.equal(uniforms.uReactive,0);
    assert.equal(document.getElementById('cloud').width,1440);
    assert.equal(document.getElementById('cloud').height,2560);
    assert.equal(media.length,1);
    const audio = document.getElementById('track').src;
    assert.ok(Buffer.from(await resolveObjectURL(audio).arrayBuffer()).equals(read('../public/darkstar.mp3')));
    URL.revokeObjectURL(audio);
  });
}
