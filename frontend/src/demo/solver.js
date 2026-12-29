// Settling-time map of any window, computed on the GPU with the same step shader as the ensemble view (float32).
import { QUAD_VS, STEP_FS } from '../lab/gl/shaders.js'
import { Engine } from '../lab/gl/engine.js'
import { context, N, REPEAT, LOCK, HOLD } from '../sim.js'

const STEPS = 25 * N                                    // horizon of the benchmark

export function makeSolver(preset) {
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null
  const p = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, QUAD_VS], [gl.FRAGMENT_SHADER, STEP_FS]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null
  gl.useProgram(p)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const a = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)

  const U = (type, name, ...v) => gl[`uniform${type}`](gl.getUniformLocation(p, name), ...v)
  const texture = (unit, w, h, data) => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    return t
  }
  const { prm, umax, orbit, lqrK, hyb, sac } = context(preset)
  texture(1, N, 1, Float32Array.from(orbit.flatMap((o, i) => [o[0], o[1], ...lqrK[i]])))
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture()); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA32F, 1, 1, 1)
  texture(3, N, 2, Float32Array.from([...hyb.K.flatMap((k, i) => [k[0], k[1], hyb.P[i][0], hyb.P[i][1]]), ...hyb.P.flatMap(q => [q[2], 0, 0, 0])]))
  texture(4, 345, 1, Engine.prototype.pack(sac))
  ;['uState', 'uOrbit', 'uHist', 'uHyb', 'uNet'].forEach((n, i) => U('1i', n, i))
  for (const [n, v] of Object.entries({ uD: prm.d, uA: prm.a, uB: prm.b, uG: prm.g, uOmega: prm.w, uH: 2 * Math.PI / prm.w / N, uUmax: umax, uSigma: 0, uTol: LOCK, uR2in: hyb.r ** 2, uR2out: hyb.r_exit ** 2 })) U('1f', n, v)
  U('1i', 'uL', N); U('1i', 'uMode', 4)

  const fbo = gl.createFramebuffer()
  let job = 0, batch = 8
  // resolves to a tile, or null when a newer request replaced this one
  const solve = async (win, W, H) => {
    const id = ++job, { x0, x1, v0, v1 } = win, seed = new Float32Array(4 * W * H)
    for (let j = 0, q = 0; j < H; j++) for (let i = 0; i < W; i++, q += 4) { seed[q] = x0 + (i + 0.5) * (x1 - x0) / W; seed[q + 1] = v1 - (j + 0.5) * (v1 - v0) / H }
    let from = texture(0, W, H, seed), to = texture(0, W, H, null), last = null
    const end = out => { gl.deleteTexture(from); gl.deleteTexture(to); return out }
    for (let k = 0; k < STEPS;) {
      const now = await new Promise(requestAnimationFrame)
      if (id !== job) return end(null)
      if (last !== null) batch = Math.max(2, Math.min(200, batch * (now - last < 21 ? 1.25 : 0.7)))      // keep the page at its frame rate
      last = now
      gl.viewport(0, 0, W, H); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.activeTexture(gl.TEXTURE0)
      for (let n = 0; n < batch && k < STEPS; n++, k += REPEAT) {
        U('1i', 'uKo', k % N); U('1i', 'uKp', k % N)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0)
        gl.bindTexture(gl.TEXTURE_2D, from); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        [from, to] = [to, from]
      }
      gl.flush()
    }
    const out = new Float32Array(4 * W * H), s = new Uint8Array(W * H)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, out)
    for (let i = 0; i < s.length; i++) { const held = out[4 * i + 2]; s[i] = held >= HOLD ? Math.round(10 * (STEPS - held) / N) : 255 }
    return end({ ...win, W, H, s, single: true })
  }
  return { solve, stop: () => { job++ } }
}
