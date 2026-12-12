import './prepare.mjs';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNT, PACK, FLOW_BYTES } from '../src/data.js';
import { buildOffline } from './offline.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const assets = join(root, 'public');
if ((await stat(join(assets, 'flow.bin'))).size !== COUNT*FLOW_BYTES) throw Error('Invalid flow data');
for (let i = 0; i < Math.ceil(COUNT/PACK); ++i) {
  if (!(await stat(join(assets,'cloud',i + '.bin.gz'))).size) throw Error('Empty particle packet ' + i);
}
await mkdir(dist, { recursive:true });
const html = await readFile(join(root,'index.html'),'utf8');
await writeFile(join(dist,'index.html'), html.replace('./dist/offline/', './offline/'));
await cp(join(root,'src'), join(dist,'src'), { recursive:true });
await buildOffline(root, dist);
// Skip unchanged large files and use copy-on-write when available.
const incremental = {
  recursive:true,
  mode:constants.COPYFILE_FICLONE,
  async filter(from, to) {
    const input = await stat(from);
    if (input.isDirectory()) return true;
    const output = await stat(to).catch(() => null);
    return !output || output.size !== input.size || output.mtimeMs + 1 < input.mtimeMs;
  }
};
await cp(assets, join(dist,'assets'), incremental);
const {filter} = incremental;
await cp(join(root,'offline'), join(dist,'offline'), {
  ...incremental,
  filter: (from, to) => from !== join(root,'offline','app.js') && filter(from, to)
});
console.log('Built HTTP and local file versions with ' + COUNT + ' particle frames');
