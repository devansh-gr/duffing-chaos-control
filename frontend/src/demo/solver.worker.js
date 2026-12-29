// Settling-time map of any window, computed on the GPU with the step shader of the ensemble view (float32).
// It runs in a worker and hands the GPU about 6 ms of work at a time, with three pieces queued, so the page never waits
// for it and the GPU never waits for us.
import { QUAD_VS, STEP_FS } from '../lab/gl/shaders.js'
import { Engine } from '../lab/gl/engine.js'
import { context, N, REPEAT, LOCK, HOLD } from '../sim.js'

const STEPS = 25 * N                                    // horizon of the benchmark
let gl, U, texture, fbo, table, job = 0, perMs = 0.02   // perMs: draws of a million cells per millisecond, measured as we go

function init(preset) {
  gl = new OffscreenCanvas(1, 1).getContext('webgl2', { powerPreference: 'high-performance' })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return false
  const p = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, QUAD_VS], [gl.FRAGMENT_SHADER, STEP_FS]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return false
  gl.useProgram(p)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const a = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
  const at = {}
  U = (type, name, ...v) => gl[`uniform${type}`](at[name] ??= gl.getUniformLocation(p, name), ...v)
  texture = (unit, w, h, data) => {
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
  fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  return true
}

const mark = () => { const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); return s }
const done = async (s = mark()) => {
  while (gl.clientWaitSync(s, 0, 0) === gl.TIMEOUT_EXPIRED) await new Promise(r => setTimeout(r, 1))
  gl.deleteSync(s)
}

async function solve({ id, win, W, H }) {
  const { x0, x1, v0, v1 } = win, seed = new Float32Array(4 * W * H), cells = W * H / 1e6
  for (let j = 0, q = 0; j < H; j++) for (let i = 0; i < W; i++, q += 4) { seed[q] = x0 + (i + 0.5) * (x1 - x0) / W; seed[q + 1] = v1 - (j + 0.5) * (v1 - v0) / H }
  let from = texture(0, W, H, seed), to = texture(0, W, H, null)
  const free = () => { gl.deleteTexture(from); gl.deleteTexture(to) }
  const queue = []
  let t = performance.now()
  for (let k = 0; k < STEPS;) {
    const n = Math.max(1, Math.min(200, Math.round(6 * perMs / cells)))
    gl.viewport(0, 0, W, H); gl.activeTexture(gl.TEXTURE0)
    let i = 0
    for (; i < n && k < STEPS; i++, k += REPEAT) {
      U('1i', 'uKo', k % N); U('1i', 'uKp', k % N)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0)
      gl.bindTexture(gl.TEXTURE_2D, from); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      [from, to] = [to, from]
    }
    queue.push([mark(), i])
    if (queue.length < 3) continue
    const [s, m] = queue.shift()
    await done(s)
    if (id !== job) { queue.forEach(q => gl.deleteSync(q[0])); return free() }
    const now = performance.now()
    perMs += 0.3 * (Math.min(4 * perMs, m * cells / Math.max(0.5, now - t)) - perMs); t = now
  }
  queue.forEach(q => gl.deleteSync(q[0]))
  const bytes = 16 * W * H, pbo = gl.createBuffer()
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ)
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, 0)
  await done()
  const out = new Float32Array(4 * W * H)
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.deleteBuffer(pbo); free()
  if (id !== job) return
  const px = new Uint32Array(W * H)
  for (let i = 0; i < px.length; i++) { const held = out[4 * i + 2]; px[i] = table[held >= HOLD ? Math.round(10 * (STEPS - held) / N) : 255] }
  const cv = await createImageBitmap(new ImageData(new Uint8ClampedArray(px.buffer), W, H))
  postMessage({ id, tile: { ...win, W, H, cv, single: true } }, [cv])
}

onmessage = ({ data }) => {
  if (data.preset) { table = data.table; postMessage({ ready: init(data.preset) }); return }
  job = data.id
  if (data.win) solve(data)
}
