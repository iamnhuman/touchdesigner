import { limit } from './data.js';

export class Soundtrack {
  #media;
  #context;
  #analyser;
  #spectrum;
  #output;
  #capture;
  #lastBass = 0;
  levels = new Float32Array(3);
  constructor(media) { this.#media = media; }
  #connect() {
    // Called synchronously on a user gesture, including the first play on iOS.
    if (!this.#context && window.AudioContext) {
      const ctx = this.#context = new AudioContext();
      const source = ctx.createMediaElementSource(this.#media);
      this.#analyser = ctx.createAnalyser();
      this.#analyser.fftSize = 2048;
      this.#analyser.smoothingTimeConstant = .45;
      this.#spectrum = new Uint8Array(this.#analyser.frequencyBinCount);
      this.#output = ctx.createGain();
      this.#output.gain.value = this.#media.muted ? 0 : 1;
      this.#media.muted = false;
      source.connect(this.#analyser).connect(this.#output).connect(ctx.destination);
    }
  }
  capture() {
    this.#connect();
    if (!this.#context) throw Error('В этом браузере недоступна запись звука');
    if (!this.#capture) {
      this.#capture = this.#context.createMediaStreamDestination();
      // Record before the monitor gain, including when the preview is muted.
      this.#analyser.connect(this.#capture);
    }
    return this.#capture.stream;
  }
  play() {
    this.#connect();
    return Promise.all([this.#context?.resume(), this.#media.play()]);
  }
  pause() { this.#media.pause(); }
  mute(muted) {
    if (this.#output) this.#output.gain.setTargetAtTime(muted ? 0 : 1, this.#context.currentTime, .012);
    else this.#media.muted = muted;
  }
  reset() {
    this.#lastBass = 0;
    this.levels.fill(0);
  }
  sample() {
    if (!this.#analyser) return this.levels;
    const bins = this.#spectrum;
    this.#analyser.getByteFrequencyData(bins);
    const step = this.#context.sampleRate / this.#analyser.fftSize;
    function band(low, high) {
      let energy = 0;
      const a = Math.ceil(low / step), b = Math.ceil(high / step);
      for (let i = a; i < b; i++) energy += bins[i] * bins[i];
      return Math.sqrt(energy / (b-a)) / 255;
    }
    const bass = band(28, 145);
    const kick = Math.max(0, bass - this.#lastBass);
    this.#lastBass = this.#lastBass * .8 + .2 * bass;
    this.levels[0] = limit((bass-.46)*1.45 + 1.45*kick, 0, 1.2);
    this.levels[1] = limit((band(160, 1450) - .28)*1.8, 0, 1);
    this.levels[2] = limit((band(3200, 12000) - .17)*2, 0, 1);
    return this.levels;
  }
}
