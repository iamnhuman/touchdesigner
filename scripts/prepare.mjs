import { mkdir, readFile, rename, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { COUNT, FLOW_BYTES } from '../src/data.js';
import { packetNames, packetPrefix, packetSuffix } from './offline.mjs';

// The offline packets are also the distribution format in Git. Recover the
// binary HTTP cache without executing any code from those scripts.
const root = fileURLToPath(new URL('../', import.meta.url));
await mkdir(join(root,'public','cloud'), {recursive:true});
for (const name of packetNames) {
  const cache = join(root, 'public', name);
  const source = join(root, 'offline', name + '.js');
  const existing = await stat(cache).catch(() => null);
  const packed = await stat(source).catch(() => null);
  if (existing?.size && (!packed || existing.mtimeMs + 1 >= packed.mtimeMs)) continue;
  if (!packed) throw Error('Missing particle data: ' + name);
  const text = await readFile(source, 'utf8');
  if (!text.startsWith(packetPrefix) || !text.endsWith(packetSuffix)) throw Error('Invalid wrapper: ' + source);
  const encoded = text.slice(packetPrefix.length, -packetSuffix.length);
  const bytes = Buffer.from(encoded,'base64');
  if (bytes.toString('base64') !== encoded || bytes.readUInt16BE(0) !== 0x1f8b) throw Error('Invalid data: ' + source);
  const flow = name === 'flow.bin';
  const data = flow ? gunzipSync(bytes,{maxOutputLength:COUNT*FLOW_BYTES}) : bytes;
  if (flow && data.length !== COUNT*FLOW_BYTES) throw Error('Invalid flow data');
  if (!existing || !(await readFile(cache)).equals(data)) {
    const temp = cache + '.' + process.pid + '.tmp';
    await writeFile(temp, data);
    await rename(temp, cache);
  }
  // Synchronize timestamps so a subsequent build does not needlessly
  // recompress these same bytes and dirty versioned packets.
  await utimes(cache, packed.atime, packed.mtime);
}
