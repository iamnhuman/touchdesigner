import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { COUNT, PACK } from '../src/data.js';

export const packetPrefix = 'document.currentScript.receive?.("';
export const packetSuffix = '");\n';
export const packetNames = ['flow.bin', ...Array.from({length:Math.ceil(COUNT/PACK)}, (_,i) => 'cloud/' + i + '.bin.gz')];

export async function buildOffline(root, dist) {
  const local = join(root, 'offline');
  const source = name => readFile(join(root, 'src', name), 'utf8');
  const asset = name => join(root, 'public', name);
  await mkdir(join(local, 'cloud'), { recursive:true });
  // Each source file uses named imports and exports. Link them in dependency
  // order, substituting a disk loader for the HTTP asset module.
  const names = ['splat.vert','splat.frag','screen.vert','screen.frag'];
  const shaders = Object.fromEntries(await Promise.all(names.map(async name => [name, await source(name)])));
  const parts = [
    '(() => { "use strict";',
    'const localShaders = ' + JSON.stringify(shaders) + ';',
    'const localTrack = "' + await readFile(asset('darkstar.mp3'), 'base64') + '";',
    await readFile(join(root, 'scripts/local-assets.js'), 'utf8'),
  ];
  for (const name of ['data','motion','sound','recording','renderer','controls','app']) {
    const js = await source(name + '.js');
    parts.push(js.replace(/^import \{[^}\n]+\} from '\.\/\w+\.js';$/gm, '').replace(/^export /gm, ''));
  }
  parts.push('})();');
  await mkdir(join(dist, 'offline'), {recursive:true});
  for (const [folder, media] of [[root, '../public/'], [dist, '../assets/']]) {
    const code = [parts[0], 'const localMediaDirectory = ' + JSON.stringify(media) + ';', ...parts.slice(1)].join('\n');
    new Script(code, {filename:'offline/app.js'});
    const target = join(folder,'offline','app.js');
    if (await readFile(target, 'utf8').catch(() => '') !== code) await writeFile(target, code);
  }

  // Classic scripts may read local files, while fetch(file:...) is blocked.
  // Only pack the few seconds requested at runtime into the JS heap.
  async function pack(name) {
    const output = join(local, name + '.js');
    const previous = await stat(output).catch(() => null);
    if (previous?.size && previous.mtimeMs + 1 >= (await stat(asset(name))).mtimeMs) return;
    let contents = await readFile(asset(name));
    if (name === 'flow.bin') contents = gzipSync(contents, {level: 2});
    await writeFile(output, packetPrefix + contents.toString('base64') + packetSuffix);
  }
  for (const name of packetNames) await pack(name);
}
