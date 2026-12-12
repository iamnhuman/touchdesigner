// Included by scripts/build.mjs only in the local, classic-script build.
// Each request owns its callback, including across rapid seeks.
const localRoot = document.currentScript.src ? new URL('.', document.currentScript.src) : null;

function decodeBase64(text) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i=0; i<bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function mediaUrl(name) {
  if (name === 'darkstar.mp3') {
    // Web Audio cannot analyse an element from another opaque file origin.
    return URL.createObjectURL(new Blob([decodeBase64(localTrack)], {type:'audio/mpeg'}));
  }
  if (localRoot) return new URL(localMediaDirectory + name, localRoot).href;
  const part = document.getElementById('data-' + name);
  const url = URL.createObjectURL(new Blob([decodeBase64(part.textContent)], {type:'video/mp4'}));
  part.remove();
  return url;
}

function loadShader(name) {
  return localShaders[name];
}

async function readBinary(path, signal) {
  const name = path.slice('/assets/'.length);
  if (!localRoot) {
    if (signal?.aborted) throw signal.reason;
    const part = document.getElementById('data-' + name);
    if (!part) throw Error('Нет блока данных ' + name);
    return decodeBase64(part.textContent).buffer;
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const script = document.createElement('script');
    const abort = () => finish(signal.reason);
    function finish(error, bytes) {
      signal?.removeEventListener('abort', abort);
      script.receive = script.onload = script.onerror = null;
      script.remove();
      if (error) reject(error);
      else resolve(bytes);
    }
    script.src = new URL(name + '.js', localRoot).href;
    script.receive = encoded => {
      try {
        finish(null, decodeBase64(encoded).buffer);
      } catch (error) {
        finish(error);
      }
    };
    script.onerror = script.onload = () => finish(Error('Не удалось загрузить ' + path));
    signal?.addEventListener('abort', abort, { once: true });
    document.head.append(script);
  });
}
