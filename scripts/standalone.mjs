import './build.mjs';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { packetNames, packetPrefix, packetSuffix } from './offline.mjs';

const root = new URL('../', import.meta.url);
const read = (name, encoding) => readFile(new URL(name, root), encoding);
const folder = new URL('standalone/', root);
const output = new URL('index.html', folder);
const temporary = new URL('index-' + process.pid + '.tmp', folder);
const css = await read('src/style.css', 'utf8');
const app = await read('offline/app.js', 'utf8');
const html = await read('index.html', 'utf8');
const stylesheet = /<link\b[^>]*href=["']\.\/src\/style\.css(?:\?[^"']*)?["'][^>]*>/i;
const launcher = /<script\b[^>]*src=["']\.\/src\/launch\.js(?:\?[^"']*)?["'][^>]*>\s*<\/script>/i;
if (!stylesheet.test(html) || !launcher.test(html) || !html.includes('</body>')) {
  throw Error('Missing stylesheet, launcher or closing body in index.html');
}
if (/<\/style/i.test(css) || /<\/script/i.test(app)) throw Error('Unexpected closing tag in inline source');
const [head, tail] = html.replace(stylesheet, () => '<style>\n' + css + '\n</style>')
  .replace(launcher, '').split('</body>');

// Keep every base64 block separate. A single JS string for the whole document
// would exceed the runtime string length limit on some platforms.
async function* page() {
  yield head;
  yield '<progress id="reading" aria-label="Загрузка сцены" max="' + (packetNames.length + 1) +
    '" value="0" style="position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:9rem;height:3px;accent-color:var(--ember)"></progress>\n';
  const prefix = Buffer.from(packetPrefix), suffix = Buffer.from(packetSuffix);
  let completed = 0;
  for (const name of [...packetNames, 'reference.mp4']) {
    yield '<script type="application/octet-stream" id="data-' + name + '">';
    if (name === 'reference.mp4') {
      yield await read('public/reference.mp4', 'base64');
    } else {
      const script = await read('offline/' + name + '.js');
      const payload = script.subarray(prefix.length, -suffix.length);
      if (!script.subarray(0, prefix.length).equals(prefix) || !script.subarray(-suffix.length).equals(suffix)
          || !payload.length || payload.length % 4 || payload.includes('<')) throw Error('Invalid packet ' + name);
      yield payload;
    }
    yield '</script>\n';
    if (++completed % 8 === 0) yield '<script>document.getElementById("reading").value=' + completed + '</script>\n';
  }
  yield '<script>document.getElementById("reading").remove()</script>\n<script>';
  yield app;
  yield '</script>\n</body>' + tail;
}

await mkdir(folder, { recursive:true });
try {
  await pipeline(page(), createWriteStream(temporary));
  await rename(temporary, output);
} catch (error) {
  await unlink(temporary).catch(() => {});
  throw error;
}
console.log('Built standalone/index.html (' + ((await stat(output)).size / 1048576).toFixed(1) + ' MiB)');
