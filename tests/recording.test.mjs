import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startRecording } from '../src/recording.js';

// No browser, output files or media devices. The mock preserves the ordering
// of the last dataavailable and stop events in the MediaRecorder API.
function setup(t, width = 720, supports = () => true) {
  const track = () => ({ readyState:'live', stop() { this.readyState = 'ended'; } });
  const audio = track(), video = track();
  const sound = { getAudioTracks: () => [audio] };
  const canvas = {
    width,
    captureStream(fps) {
      this.fps = fps;
      return { getVideoTracks: () => [video] };
    }
  };
  class Stream {
    constructor(tracks) { this.tracks = tracks; }
  }
  class Recorder {
    static isTypeSupported = supports;
    constructor(stream, options) {
      this.stream = stream;
      this.options = options;
      this.mimeType = options.mimeType;
    }
    start() {
      Recorder.active = this;
      this.state = 'recording';
    }
    pause() { this.state = 'paused'; }
    resume() { this.state = 'recording'; }
    add(chunk) {
      this.ondataavailable?.({data:new Blob([chunk],{type:this.mimeType})});
    }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => { this.add('last'); this.onstop?.(); });
    }
  }
  for (const [key, value] of Object.entries({MediaStream:Stream, MediaRecorder:Recorder})) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable:true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  return { canvas, sound, video, audio, Recorder };
}

test('recording combines canvas and audio and flushes the last MP4 chunk', async t => {
  const {canvas,sound,video,audio,Recorder} = setup(t);
  const session = startRecording(canvas,sound);
  const recorder = Recorder.active;
  assert.deepEqual(recorder.stream.tracks, [video,audio]);
  assert.equal(canvas.fps,60);
  recorder.add('');
  recorder.add('first');
  session.finish();
  assert.equal(video.readyState,'live');
  const blob = await session.result;
  assert.match(blob.type,/^video\/mp4/);
  assert.equal(await blob.text(),'firstlast');
  assert.equal(video.readyState,'ended');
  assert.equal(audio.readyState,'live');
});

test('HD uses a high bitrate and falls back to WebM', async t => {
  const {canvas,sound,Recorder} = setup(t,1440,mime => mime.startsWith('video/webm'));
  const session = startRecording(canvas,sound);
  assert.equal(canvas.fps,30);
  assert.ok(Recorder.active.options.videoBitsPerSecond >= 40_000_000);
  const blob = await session.finish();
  assert.match(blob.type,/^video\/webm/);
});

test('waiting for a remote packet holds the recorder until the media resumes', async t => {
  const {canvas,sound,Recorder} = setup(t);
  const session = startRecording(canvas,sound);
  session.suspend(true);
  assert.equal(Recorder.active.state,'paused');
  session.suspend(false);
  assert.equal(Recorder.active.state,'recording');
  await session.cancel();
});

test('cancellation discards partial data and preserves the music track', async t => {
  const {canvas,sound,video,audio,Recorder} = setup(t);
  const session = startRecording(canvas,sound);
  Recorder.active.add('partial');
  session.cancel();
  assert.equal(await session.result,null);
  assert.equal(video.readyState,'ended');
  assert.equal(audio.readyState,'live');
});

test('encoder errors release the capture track and reject the result', async t => {
  const {canvas,sound,video,audio,Recorder} = setup(t);
  const session = startRecording(canvas,sound);
  Recorder.active.onerror({ error: Error('codec failure') });
  await assert.rejects(session.result,/codec failure/);
  assert.equal(video.readyState,'ended');
  assert.equal(audio.readyState,'live');
});

test('no usable encoder releases the canvas track without stopping audio', t => {
  const {canvas,sound,video,audio} = setup(t,720,()=>false);
  assert.throws(() => startRecording(canvas,sound), /MP4/);
  assert.equal(video.readyState,'ended');
  assert.equal(audio.readyState,'live');
});
