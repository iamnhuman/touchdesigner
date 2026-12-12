import { NX, NY } from './motion.js';
import { FLOW_BYTES } from './data.js';
import { loadShader } from './assets.js';

async function program(gl, name) {
  const p = gl.createProgram();
  const sources = await Promise.all([loadShader(name + '.vert'), loadShader(name + '.frag')]);
  for (const [i, type] of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].entries()) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, sources[i]);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(p, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  return p;
}

export async function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance'
  });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) {
    throw Error('Для облака частиц нужен WebGL 2 с поддержкой RGBA16F. Проверь аппаратное ускорение.');
  }
  const [splat, screen] = await Promise.all([program(gl, 'splat'), program(gl, 'screen')]);
  const uniforms = {};
  for (const name of ['Layer', 'Flow', 'Displacement', 'Density', 'Orbit', 'Reactive', 'Time', 'Sound', 'Phase', 'Scale', 'Zoom', 'Pan']) {
    uniforms[name] = gl.getUniformLocation(splat, 'u' + name);
  }
  function texture(unit, format, width, height) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
  gl.disable(gl.DITHER);
  gl.clearColor(0, 0, 0, 0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.useProgram(splat);
  gl.uniform1i(uniforms.Flow, 0);
  gl.uniform1i(uniforms.Displacement, 1);
  gl.uniform1i(uniforms.Density, 3);
  texture(0, gl.RG8, 90, 160);
  texture(1, gl.RGBA16F, NX, NY);
  texture(3, gl.RGB8, 180, 320);
  const fbo = gl.createFramebuffer();
  let accum, scale;
  function resize(next) {
    if (next === scale) return;
    const width = 720*next, height = 1280*next;
    const target = texture(2, gl.RGBA16F, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const attach = t => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    attach(target);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(target);
      if (accum) {
        attach(accum);
        gl.bindTexture(gl.TEXTURE_2D, accum);
      }
      throw Error('Не удалось создать буфер света');
    }
    if (accum) gl.deleteTexture(accum);
    accum = target;
    scale = next;
    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
  }
  resize(1);
  gl.useProgram(screen);
  gl.uniform1i(gl.getUniformLocation(screen, 'uCloud'), 2);

  // With a disabled integer vertex input WebGL still checks its generic value.
  gl.vertexAttribI4ui(1, 0, 0, 0, 0);
  function layer(i) {
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(i);
    if (i === 0) gl.vertexAttribPointer(0, 3, gl.UNSIGNED_BYTE, true, 3, 0);
    else gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 4, 0);
    return { vao, buffer };
  }
  const layers = [layer(0), layer(1)];
  const still = new Uint8Array(FLOW_BYTES).fill(128);
  let previous, hadFlow, densityFrame;
  function render(frame, flow, { orbit, time, delta, sound, phase, zoom, pan }) {
    const changed = previous !== frame;
    if (scale === 2 && densityFrame !== frame) {
      gl.activeTexture(gl.TEXTURE3);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 180, 320, gl.RGB, gl.UNSIGNED_BYTE, frame.light);
      densityFrame = frame;
    }
    if (changed || hadFlow !== !!flow) {
      gl.activeTexture(gl.TEXTURE0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 90, 160, gl.RG, gl.UNSIGNED_BYTE, flow ?? still);
      hadFlow = !!flow;
    }
    if (delta) {
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NX, NY, gl.RGBA, gl.FLOAT, delta);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(splat);
    gl.uniform1f(uniforms.Scale, scale);
    gl.uniform1f(uniforms.Zoom, zoom);
    gl.uniform2fv(uniforms.Pan, pan);
    gl.uniform2fv(uniforms.Orbit, orbit);
    gl.uniform1f(uniforms.Time, time);
    gl.uniform1f(uniforms.Phase, phase);
    gl.uniform3fv(uniforms.Sound, sound);
    gl.uniform1f(uniforms.Reactive, delta ? 1 : 0);
    gl.enable(gl.BLEND);
    for (let i = 0; i < layers.length; ++i) {
      const { vao, buffer } = layers[i];
      gl.bindVertexArray(vao);
      if (changed) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, i ? frame.grains : frame.light, gl.STREAM_DRAW);
      }
      gl.uniform1i(uniforms.Layer, i);
      gl.drawArrays(gl.POINTS, 0, i ? frame.grains.length : frame.light.length / 3);
    }
    if (scale === 2) {
      // Sample a volume inside each cell, then split each bright crest along
      // its tangent. These points exist in scene coordinates before zoom.
      gl.bindVertexArray(layers[0].vao);
      gl.uniform1i(uniforms.Layer, 2);
      gl.drawArraysInstanced(gl.POINTS, 0, frame.light.length / 3, 8);
      gl.bindVertexArray(layers[1].vao);
      gl.uniform1i(uniforms.Layer, 3);
      gl.drawArraysInstanced(gl.POINTS, 0, frame.grains.length, 5);
    }
    previous = frame;
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    gl.useProgram(screen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  render.resize = resize;
  return render;
}
