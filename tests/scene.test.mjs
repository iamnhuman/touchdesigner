import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { COUNT, PACK, FPS, PERIOD, FLOW_BYTES, LIGHT_BYTES, TRACK_LENGTH, timeForFrame, trackFrame, frameAt, unpack } from '../src/data.js';
import { Motion, NX, NY } from '../src/motion.js';
import { seekAngle } from '../src/controls.js';
import { Soundtrack } from '../src/sound.js';

async function packet(id) {
  const bytes = gunzipSync(await readFile(new URL('../public/cloud/'+id+'.bin.gz', import.meta.url)));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset+bytes.byteLength);
}

test('presentation timestamps and interior seeks land on every one of the 1802 frames', () => {
  for (let i=0;i<COUNT;i++) {
    assert.equal(frameAt(i/FPS),i);
    assert.equal(frameAt((i+.1)/FPS),i);
  }
  assert.equal(frameAt(PERIOD), COUNT-1);
  assert.equal(frameAt(-1),0);
});

test('the dial sweeps clockwise from twelve', () => {
  assert.deepEqual([[0,-1],[1,0],[0,1],[-1,0]].map(x=>seekAngle(...x)), [0,.25,.5,.75]);
});

test('one uninterrupted Darkstar play covers all frames and stops at the last frame', () => {
  assert.ok(TRACK_LENGTH > 44 && TRACK_LENGTH < 44.25);
  assert.equal(trackFrame(0),0);
  for(let i=0;i<COUNT;i++) {
    const t = timeForFrame(i);
    assert.equal(trackFrame(t), i);
    assert.equal(frameAt(t * PERIOD / TRACK_LENGTH), i);
  }
  assert.equal(trackFrame(TRACK_LENGTH),COUNT-1);
  assert.equal(trackFrame(60),COUNT-1);
});

test('all packets decode in order, grain positions fit the sensor and flow spans the entire sequence', async () => {
  let n = 0;
  const flow = await stat(new URL('../public/flow.bin', import.meta.url));
  assert.equal(flow.size, COUNT*FLOW_BYTES);
  for (let i=0; i<Math.ceil(COUNT / PACK); i++) {
    for (const frame of unpack(await packet(i),i)) {
      assert.equal(frame.id, n++);
      assert.equal(frame.light.length, LIGHT_BYTES);
      assert.ok(frame.grains.length > 0);
      for (const g of frame.grains) {
        if ((g&1023) >= 720 || ((g>>>10)&2047) >= 1280) assert.fail('Off-screen grain in frame '+frame.id);
      }
    }
  }
  assert.equal(n,COUNT);
});

test('an out-of-order or truncated packet cannot be drawn', async () => {
  const chunk = await packet(0);
  assert.throws(() => unpack(chunk,1));
  assert.throws(() => unpack(chunk.slice(0,64),0));
});

test('spring field is still in silence and returns to rest following a kick', () => {
  const field = new Motion();
  const silence = [0,0,0];
  const flow = new Uint8Array(FLOW_BYTES).fill(128);
  field.advance(1/60,0,silence,flow);
  assert.ok(field.delta.every(x=>x===0));
  field.advance(1/30,0,[1,.7,.4],flow);
  assert.ok(field.delta.some(x=>Math.abs(x)>.25));
  for (let i=0;i<180;i++) field.advance(1/60,i/60,silence,flow);
  assert.ok(field.delta.every(x=>Math.abs(x)<.0001));
  assert.equal(field.delta.length,NX*NY*4);
  field.advance(30,.5,[1,1,1],flow);
  assert.ok(field.delta.every(Number.isFinite));
  field.reset();
  assert.ok(field.delta.every(x=>x===0));
});

test('seeking clears sound levels from the previous beat', () => {
  const media = {duration:TRACK_LENGTH, currentTime:13};
  const sound = new Soundtrack(media);
  sound.levels.fill(1);
  sound.reset();
  assert.deepEqual(Array.from(sound.levels),[0,0,0]);
  assert.equal(media.currentTime,13);
});
