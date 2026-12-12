import { readBinary } from './assets.js';

export const FPS = 30;
export const COUNT = 1802;
export const PERIOD = COUNT / FPS;
export const PACK = 15;
export const FLOW_BYTES = 90 * 160 * 2;
export const LIGHT_BYTES = 180 * 320 * 3;
export const limit = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const frameAt = seconds => limit(Math.floor(seconds * FPS + 1e-5), 0, COUNT - 1);

// One pass through the track. The video and particle field share the same
// source-frame coordinates while audio always plays at its recorded speed.
export const TRACK_LENGTH = 1949231 / 44100;
export const timeForFrame = (id, duration = TRACK_LENGTH) =>
  (limit(id,0,COUNT-1) + .1) * duration / COUNT;
export const trackFrame = (seconds, duration = TRACK_LENGTH) =>
  frameAt(seconds * PERIOD / duration);

export function unpack(buffer, index) {
  const view = new DataView(buffer);
  let p = 0;
  function word() {
    const n = view.getUint32(p, true);
    p += 4;
    return n;
  }
  if (word() !== 0x31534454 || word() !== index * PACK) throw Error('Повреждён заголовок данных частиц');
  const count = word();
  if (count !== Math.min(PACK, COUNT - index * PACK)) throw Error('Пропущены кадры');
  const frames = [];
  for (let i = 0; i < count; ++i) {
    const n = word();
    const light = new Uint8Array(buffer, p, LIGHT_BYTES);
    p += LIGHT_BYTES;
    const grains = new Uint32Array(buffer, p, n);
    p += n * 4;
    frames.push({ id: index * PACK + i, light, grains });
  }
  if (p !== buffer.byteLength) throw Error('Неверная длина данных частиц');
  return frames;
}

async function binary(path, signal) {
  const data = await readBinary(path, signal);
  // Also works on static hosts which return a gzip file as opaque data.
  if (new DataView(data).getUint16(0) === 0x1f8b) {
    const inflating = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(inflating).arrayBuffer();
  }
  return data;
}

// Stream half-second slices. Seeking never queues the entire film in memory.
export class FieldStream {
  #packets = new Map();
  #pending = new Map();
  #last = -1;
  #flows;
  ondata = () => {};
  onerror = () => {};

  async loadFlow() {
    const data = await binary('/assets/flow.bin');
    if (data.byteLength !== FLOW_BYTES * COUNT) throw Error('Повреждено поле движения');
    this.#flows = data;
    this.ondata();
  }
  get(id) {
    return this.#packets.get(Math.floor(id / PACK))?.[id % PACK];
  }
  flow(id) {
    if (this.#flows) return new Uint8Array(this.#flows, id * FLOW_BYTES, FLOW_BYTES);
  }
  async #load(index) {
    const controller = new AbortController();
    this.#pending.set(index, controller);
    try {
      const buffer = await binary('/assets/cloud/' + index + '.bin.gz', controller.signal);
      if (controller.signal.aborted) return;
      this.#packets.set(index, unpack(buffer, index));
      this.ondata();
    } catch (error) {
      if (!controller.signal.aborted) this.onerror(error);
    } finally {
      if (this.#pending.get(index) === controller) this.#pending.delete(index);
    }
  }
  prefetch(id) {
    const index = Math.floor(id / PACK);
    if (index === this.#last) return;
    this.#last = index;
    const n = Math.ceil(COUNT / PACK);
    const keep = new Set([index, (index + 1) % n, (index + 2) % n, (index + 3) % n]);
    for (const [i, request] of this.#pending) {
      if (!keep.has(i)) {
        request.abort();
        this.#pending.delete(i);
      }
    }
    for (const i of this.#packets.keys()) {
      if (!keep.has(i) && i !== index - 1 && i !== 0) this.#packets.delete(i);
    }
    for (const i of keep) {
      if (!this.#packets.has(i) && !this.#pending.has(i)) this.#load(i);
    }
  }
}
