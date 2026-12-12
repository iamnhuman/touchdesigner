import { FieldStream, FPS, COUNT, PACK, PERIOD, TRACK_LENGTH, frameAt, timeForFrame, trackFrame, limit } from './data.js';
import { createRenderer } from './renderer.js';
import { Motion } from './motion.js';
import { Soundtrack } from './sound.js';
import { startRecording, saveRecording } from './recording.js';
import { bindControls } from './controls.js';
import { mediaUrl } from './assets.js';

const solo = new URLSearchParams(location.search).has('solo');
document.body.classList.toggle('solo', solo);
const element = id => document.getElementById(id);
const video = element('clock'), audio = element('track'), cloud = element('cloud');
const hdButton = element('hd'), downloadButton = element('download');
const right = solo ? null : element('reference').getContext('2d', {alpha:false});
const spill = element('spill').getContext('2d');
const track = new Soundtrack(audio);
const fields = new FieldStream();
const motion = new Motion();
const orbit = new Float32Array(2);
const hasVideoCallback = !solo && typeof video.requestVideoFrameCallback === 'function';
const duration = () => Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : TRACK_LENGTH;
let render, playing = false, failed = false, want = 0, shown = -1;
let lastTick = 0, lastSync = 0, generation = 0, lastVideoCallback = 0;
let dirty = true, raf = 0, hd = false, recording = null;
let buffering = false;
const controls = bindControls({
  play, seek, solo, toggleHD, download, redraw: refresh,
  recording: () => !!recording,
  mute: muted => track.mute(muted),
  onLiveChange() {
    motion.reset();
    track.reset();
    refresh();
  },
  rotate(x,y) {
    orbit[0] = x;
    orbit[1] = y;
    refresh();
  }
});

function stop(error) {
  if (failed) return;
  failed = true;
  element('loading').hidden = true;
  recording?.cancel();
  play(false);
  controls.error(error);
  console.error(error);
}

function toggleHD() {
  if (!render || recording || failed) return;
  try {
    render.resize(hd ? 1 : 2);
    hd = !hd;
    hdButton.setAttribute('aria-pressed', String(hd));
    controls.message(hd ? 'HD · 1440 × 2560' : '720 × 1280');
    refresh();
  } catch (error) {
    controls.message(error.message);
  }
}

function play(enabled) {
  ++generation;
  playing = enabled && !failed;
  controls.play(playing);
  if (!playing) {
    buffering = false;
    if (shown >= 0) element('loading').hidden = true;
    video.pause();
    track.pause();
    refresh();
    return;
  }
  if (audio.ended || want === COUNT-1) seek(0);
  resumeMedia();
}

function resumeMedia() {
  const token = generation;
  buffering = false;
  element('loading').hidden = true;
  recording?.suspend(false);
  lastTick = performance.now();
  // The MP3 is always played once at its native rate. The guide is retimed
  // to cover all 1802 frames during the same audio interval.
  if (!solo) video.playbackRate = PERIOD / duration();
  Promise.all([track.play(), solo ? undefined : video.play()]).catch(error => {
    if (token === generation) stop(error);
  });
  schedule();
}

// If a packet is late, hold all three clocks. Without this, on a slow
// connection every request can be overtaken by the next prefetch window.
function waitForPackets() {
  if (buffering) return;
  buffering = true;
  ++generation;
  recording?.suspend(true);
  video.pause();
  track.pause();
  element('loading').hidden = false;
}

function seek(id) {
  if (failed || (!solo && video.readyState === 0)) return;
  motion.reset();
  track.reset();
  target(id);
  audio.currentTime = id ? timeForFrame(id,duration()) : 0;
  if (!solo) video.currentTime = id ? timeForFrame(id,PERIOD) : 0;
  refresh();
}

function exportUI(active) {
  document.body.classList.toggle('recording',active);
  const label = active ? 'Завершить и сохранить фрагмент' : 'Скачать видео левой сцены со звуком';
  downloadButton.title = label;
  downloadButton.setAttribute('aria-label',label);
  for (const button of [hdButton,element('play'),element('live')]) button.disabled = active;
  element('elapsed').textContent = '';
  controls.show();
}

// MediaRecorder sees only the drawing buffer of the WebGL canvas. This
// excludes DOM controls, the ambient background and the comparison video.
function download() {
  if (!render || failed) return;
  if (recording) {
    play(false);
    recording.finish();
    return;
  }
  try {
    const session = startRecording(cloud, track.capture());
    recording = session;
    const outputHD = hd;
    session.result.then(blob => {
      if (blob) saveRecording(blob, outputHD);
    }).catch(error => {
      controls.error(error);
    }).finally(() => {
      recording = null;
      exportUI(false);
    });
    play(false);
    exportUI(true);
    orbit.fill(0);
    seek(0);
    drawCloud(fields.get(0), 0);
    play(true);
  } catch (error) {
    recording?.cancel();
    controls.error(error);
  }
}

function refresh() {
  dirty = true;
  schedule();
}
function schedule() {
  if (!raf && !failed) raf = requestAnimationFrame(tick);
}
function tick(now) {
  raf = 0;
  if (failed || buffering) return;
  const dt = Math.max(0, (now-lastTick)*.001);
  lastTick = now;
  if (playing) {
    const progress = audio.currentTime / duration();
    if (solo || !hasVideoCallback || now-lastVideoCallback > 110) {
      target(trackFrame(audio.currentTime, duration()));
    }
    if (!solo && !video.seeking && now-lastSync > 500) {
      const desired = progress * PERIOD;
      if (Math.abs(desired-video.currentTime) > .10) video.currentTime = desired;
      lastSync = now;
    }
    if (recording) {
      element('elapsed').textContent = '0:' + String(Math.floor(audio.currentTime)).padStart(2,'0') + ' / 0:44';
    }
  }
  if (playing && !fields.get(want)) return waitForPackets();
  if (dirty || playing && controls.reactive) paint(dt);
  if (playing) schedule();
}

function target(id) {
  if (want === id) return;
  want = id;
  fields.prefetch(want);
  dirty = true;
}

function drawCloud(frame, dt) {
  const flow = fields.flow(frame.id);
  const active = controls.reactive && playing;
  const sound = active ? track.sample() : track.levels;
  if (active) motion.advance(dt, frame.id/FPS, sound, flow);
  const phase = active ? limit(audio.currentTime * COUNT / duration() - frame.id, 0, .95) : 0;
  render(frame, flow, {
    orbit, time: (frame.id+phase)/FPS, phase, sound,
    zoom:controls.zoom, pan:controls.pan, delta:controls.reactive ? motion.delta : null
  });
}

function paint(dt) {
  const frame = fields.get(want);
  if (!frame || !render || (!solo && (video.readyState < 2 || video.seeking)) || failed) return;
  drawCloud(frame, dt);
  if (shown !== want) {
    right?.drawImage(video, 0, 0, 720, 1280);
    controls.position(want);
    if (shown < 0) {
      element('loading').hidden = true;
      controls.ready();
      hdButton.disabled = downloadButton.disabled = false;
    }
    shown = want;
  }
  // Let the colours at the edges diffuse into any spare space on wide screens.
  // Never read back the reference pixels (local file video can taint 2D canvases).
  if (innerWidth > innerHeight * (solo ? .83 : 1.66)) {
    const w = solo ? 144 : 72;
    spill.drawImage(cloud, 0, 0, w, 128);
    if (!solo) spill.drawImage(right.canvas, 72, 0, 72, 128);
  } else {
    spill.clearRect(0,0,144,128);
  }
  dirty = false;
}

function videoFrame(now, meta) {
  if (failed) return;
  video.requestVideoFrameCallback(videoFrame);
  if (buffering || video.seeking || audio.ended) return;
  lastVideoCallback = now;
  target(limit(Math.round(meta.mediaTime * FPS), 0, COUNT-1));
  schedule();
}
function loaded() {
  if (video.seeking) return;
  if (!solo && !audio.ended) target(frameAt(video.currentTime));
  refresh();
}

if (!solo) {
  video.addEventListener('loadeddata', loaded);
  video.addEventListener('seeked', loaded);
  video.addEventListener('error', () => stop(Error('Не удалось декодировать референс.')));
  video.src = mediaUrl('reference.mp4');
}
audio.addEventListener('error', () => stop(Error('Не удалось прочитать Darkstar.')));
audio.addEventListener('ended', () => {
  play(false);
  target(COUNT-1);
  paint(0);
  recording?.finish();
});
audio.src = mediaUrl('darkstar.mp3');
document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing) {
    play(false);
    if (recording) {
      recording.cancel();
      controls.message('Запись прервана. Оставь вкладку открытой до конца трека.');
    }
  }
});
window.addEventListener('resize',refresh);
cloud.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  recording?.cancel();
  play(false);
  render = null;
});
cloud.addEventListener('webglcontextrestored', () => startRenderer().catch(stop));
async function startRenderer() {
  render = await createRenderer(cloud);
  if (hd) render.resize(2);
  refresh();
}
fields.onerror = stop;
fields.ondata = () => {
  if (buffering && playing && fields.get(want) && fields.get(Math.min(want+PACK, COUNT-1))) {
    resumeMedia();
  }
  if (shown !== want || orbit[0] || orbit[1]) refresh();
};
fields.prefetch(0);
fields.loadFlow().catch(stop);
startRenderer().catch(stop);
if (hasVideoCallback) video.requestVideoFrameCallback(videoFrame);
if (solo || video.readyState >= 2) loaded();
