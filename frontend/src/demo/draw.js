import { N, XM, VM } from './world.js'

const INK = '#222222', RED = '#cf4446'                  // RED is the middle of the map's own colours
const STOPS = [[0, 0, 4], [27, 12, 65], [74, 12, 107], [120, 28, 109], [165, 44, 96], [207, 68, 70], [237, 105, 37], [251, 155, 6], [252, 255, 164]]   // inferno
export const shade = s => {                             // s in tenths of a period; 255 is later than 20 periods
  if (s === 255) return STOPS[0]
  const q = Math.min(0.9999, 0.12 + 0.88 * Math.max(0, 1 - s / 200) ** 1.15) * (STOPS.length - 1), i = Math.floor(q)
  return STOPS[i].map((c, j) => Math.round(c + (STOPS[i + 1][j] - c) * (q - i)))
}

export function size(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
  const c = cv.getContext('2d')
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.lineJoin = 'round'
  return [c, w, h]
}
// One scale for both axes. At zoom 1 the precomputed map just covers the picture.
export function view(w, h, cam) {
  const s = Math.max(w / (2 * XM), h / (2 * VM)) * cam.z
  return { s, X: x => w / 2 + (x - cam.x) * s, Y: v => h / 2 - (v - cam.v) * s, at: (px, py) => [cam.x + (px - w / 2) / s, cam.v - (py - h / 2) / s] }
}

const table = new Uint32Array(new Uint8ClampedArray(Array.from({ length: 256 }, (_, s) => [...shade(s), 255]).flat()).buffer)    // colour of a settling time in tenths of a period
export { table }
export function paintTile(t, s) {
  const cv = document.createElement('canvas'); cv.width = t.W; cv.height = t.H
  cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(Uint32Array.from(s, q => table[q]).buffer), t.W, t.H), 0, 0)
  return { ...t, cv, born: -1e9 }
}
// coarse tiles first; a new one fades in. Returns whether a fade is still running.
export function paintMap(cv, tiles, cam, now) {
  const [c, w, h] = size(cv), V = view(w, h, cam)
  let busy = false
  c.clearRect(0, 0, w, h)
  for (const t of tiles) {
    const X = V.X(t.x0), Y = V.Y(t.v1), W = (t.x1 - t.x0) * V.s, H = (t.v1 - t.v0) * V.s, a = Math.min(1, (now - t.born) / 260)
    if (X > w || Y > h || X + W < 0 || Y + H < 0) continue
    if (a < 1) busy = true
    c.globalAlpha = a; c.imageSmoothingEnabled = true; c.drawImage(t.cv, X, Y, W, H)
  }
  c.globalAlpha = 1
  return busy
}

function trail(c, V, path, head, colour, recent, width) {
  const L = path.length - 1, CH = 32
  c.lineCap = 'butt'; c.strokeStyle = colour
  for (let b = L; b > 0; b -= CH) {
    const a = 1 - (L - b) / N / recent
    if (a < 0.02) break
    c.beginPath(); c.moveTo(...(b === L ? head : [V.X(path[b][0]), V.Y(path[b][1])]))
    for (let i = b - (b === L ? 0 : 2); i >= Math.max(0, b - CH); i -= 2) c.lineTo(V.X(path[i][0]), V.Y(path[i][1]))
    c.globalAlpha = a; c.lineWidth = width; c.stroke()
  }
  c.globalAlpha = 1
}
const dot = (c, p, r, fill) => { c.fillStyle = fill; c.beginPath(); c.arc(...p, r, 0, 7); c.fill() }

// the target orbit and the controlled state, nothing else
export function paintRun(cv, orbit, r, mix, cam, now) {
  const [c, w, h] = size(cv), V = view(w, h, cam), P = q => [V.X(q[0]), V.Y(q[1])]
  c.clearRect(0, 0, w, h)
  const loop = () => { c.beginPath(); for (const q of orbit) c.lineTo(...P(q)); c.closePath(); c.strokeStyle = INK; c.lineWidth = 7; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke() }
  if (!r) return loop()
  const a = r.on.path, L = a.length - 1, p0 = a[Math.max(0, L - 1)], p = P([p0[0] + (a[L][0] - p0[0]) * mix, p0[1] + (a[L][1] - p0[1]) * mix])
  trail(c, V, a, p, INK, 1.5, 6); trail(c, V, a, p, '#fff', 1.5, 2)
  loop()                                                // over the trail, so the fading trail never greys it
  dot(c, p, 11, INK); dot(c, p, 8, '#fff')
  const age = (now - r.born) / 700
  if (age < 1) { c.globalAlpha = 1 - age; c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(...P(r.start), 6 + 46 * age, 0, 7); c.stroke(); c.globalAlpha = 1 }
}

// the whole recorded path of one motion, small; from step `settled` on it is drawn as the loop
export function paintMotion(cv, path, k, settled) {
  const [c, w, h] = size(cv), s = Math.min(w / 3.1, h / 2.5), L = path.length - 1, P = q => [w / 2 + q[0] * s, h / 2 - q[1] * s]
  const line = (from, to, colour, width) => { c.strokeStyle = colour; c.lineWidth = width; c.beginPath(); for (let i = Math.max(0, from); i <= to; i += 4) c.lineTo(...P(path[i])); c.stroke() }
  c.clearRect(0, 0, w, h)
  const at = settled === null ? L : Math.max(0, L - (k - settled))
  line(0, at, settled === null ? '#8a8a8a' : '#c4c4c4', 0.9)
  if (settled !== null) line(Math.max(at, L - N), L, RED, 2.4)
  dot(c, P(path[L]), 3, settled === null ? INK : RED)
}
