const recordingFormats = [
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm'
];

export function startRecording(canvas, sound) {
  if (!canvas.captureStream || !globalThis.MediaRecorder) {
    throw Error('Браузер не поддерживает запись видео с холста.');
  }
  const audio = sound?.getAudioTracks().find(t => t.readyState === 'live');
  if (!audio) throw Error('Нет звуковой дорожки для записи.');
  const hd = canvas.width > 720;
  // At 1440 × 2560 prioritise the native cadence of the source over dropped frames.
  const [video] = canvas.captureStream(hd ? 30 : 60).getVideoTracks();
  if (!video) throw Error('Не удалось захватить облако частиц.');

  let recorder;
  try {
    const stream = new MediaStream([video, audio]);
    for (const mimeType of recordingFormats) {
      if (MediaRecorder.isTypeSupported && !MediaRecorder.isTypeSupported(mimeType)) continue;
      try {
        const candidate = new MediaRecorder(stream, {
          mimeType, videoBitsPerSecond: hd ? 60_000_000 : 24_000_000, audioBitsPerSecond: 256_000
        });
        candidate.start(1000);
        recorder = candidate;
        break;
      } catch {
        // A supported container may fail to start with the current hardware encoder.
      }
    }
    if (!recorder) throw Error('Не удалось запустить запись MP4 или WebM.');
  } catch (error) {
    video.stop();
    throw error;
  }

  let cancelled = false;
  const chunks = [];
  // MediaRecorder queues the final dataavailable event before stop. Do not
  // end the canvas track until that chunk has arrived. Audio belongs to playback.
  const result = new Promise((resolve, reject) => {
    recorder.ondataavailable = ({ data }) => {
      if (!cancelled && data.size) chunks.push(data);
    };
    recorder.onerror = event => reject(event.error || Error('Ошибка кодирования видео.'));
    recorder.onstop = () => {
      if (cancelled) return resolve(null);
      if (!chunks.length) return reject(Error('Запись не содержит кадров.'));
      resolve(new Blob(chunks, { type: chunks[0].type || recorder.mimeType }));
    };
  }).finally(() => {
    recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
    video.stop();
    chunks.length = 0;
  });
  function finish() {
    if (recorder.state !== 'inactive') recorder.stop();
    return result;
  }
  function cancel() {
    cancelled = true;
    return finish();
  }
  function suspend(wait) {
    if (wait && recorder.state === 'recording') recorder.pause();
    else if (!wait && recorder.state === 'paused') recorder.resume();
  }
  return { finish, cancel, result, suspend };
}

export function saveRecording(blob, hd) {
  const link = document.createElement('a');
  const extension = blob.type.startsWith('video/mp4') ? 'mp4' : 'webm';
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = 'Darkstar' + (hd ? '-HD-' : '-') + stamp + '.' + extension;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
