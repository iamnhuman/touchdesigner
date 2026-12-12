// A damped spring lattice. Darkstar excites three vortices in the body,
// whilst neighbouring cells exchange momentum and follow the measured flow.
export const NX = 45, NY = 80;
const SIZE = NX * NY * 4;

export class Motion {
  delta = new Float32Array(SIZE);
  velocity = new Float32Array(SIZE);
  reset() {
    this.delta.fill(0);
    this.velocity.fill(0);
  }
  advance(dt, time, sound, flow) {
    const steps = Math.ceil(Math.min(dt, .08) * 120);
    if (!steps) return;
    const h = Math.min(dt, .08) / steps;
    const [bass, mid, treble] = sound;
    const d = this.delta, v = this.velocity;
    const cx = 4 * Math.sin(time * 1.28), cy = 5 * Math.cos(time * .9);
    for (let y = 1; y < NY - 1; ++y) {
      for (let x = 1; x < NX - 1; ++x) {
        const i = 4 * (x + y * NX);
        const ax = x - 22, ay = y - 38;
        const r2 = ax * ax + ay * ay;
        const mask = Math.max(0, 1 - r2 / 900);
        const dx = ax - cx, dy = ay - cy;
        const roll = (mid * 1.9 + .65 * bass) * 85 / (85 + dx * dx + dy * dy);
        const curl = mid * 122 / (40 + (ax + 10) ** 2 + (ay - 4) ** 2);
        const twist = treble * 150 / (33 + (ax - 11) ** 2 + (ay + 7) ** 2);
        const f = 2 * (x*2 + 90*y*2);
        const u = flow ? (flow[f] - 128) * .25 : 0;
        const w = flow ? (flow[f+1] - 128) * .25 : 0;
        v[i+0] += h * steps * mask * 112 * (ax*bass*1.65 - dy*roll + (ay-4)*curl - (ay+7)*twist + u*mid);
        v[i+1] += h * steps * mask * 112 * (ay*bass*1.65 + dx*roll - (ax+10)*curl + (ax-11)*twist + w*mid);
        v[i+2] += h * steps * mask * 112 * (bass * 55 - 22 * curl);
      }
    }
    const stride = 4 * NX;
    for (let step = 0; step < steps; step++) {
      for (let i = stride+4; i < SIZE-stride-4; i+=4) {
        if (i%stride === 0 || i%stride === stride-4) continue;
        for (let j=i; j<i+3; j++) {
          const lap = d[j+stride] + d[j-stride] + d[j-4] + d[j+4] - 4*d[j];
          v[j] += (360*lap - 112*d[j] - 13.5*v[j]) * h;
        }
      }
      for (let i=0; i<SIZE; ++i) d[i] += h*v[i];
    }
  }
}
