import { N, XM, VM } from './world.js'

export const ON = '#8CF4FF', OFF = '#C9C6D2'
const STOPS = [[0, 0, 4], [27, 12, 65], [74, 12, 107], [120, 28, 109], [165, 44, 96], [207, 68, 70], [237, 105, 37], [251, 155, 6], [252, 255, 164]]   // inferno
export const colour = t => {                            // t = 1 caught at once, 0 not caught
  const q = Math.max(0, Math.min(0.9999, t)) * (STOPS.length - 1), i = Math.floor(q), f = q - i
  return STOPS[i].map((c, j) => Math.round(c + (STOPS[i + 1][j] - c) * f))
}
export const shade = s => s === 255 ? [0, 0, 4] : colour(0.12 + 0.88 * Math.max(0, 1 - s / 200) ** 1.15)     // s in tenths of a period, 0 to 200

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

export function paintTile(t) {
  const cv = document.createElement('canvas'); cv.width = t.W; cv.height = t.H
  const c = cv.getContext('2d'), im = c.createImageData(t.W, t.H), table = Array.from({ length: 256 }, (_, s) => shade(s))
  for (let i = 0; i < t.s.length; i++) { const q = table[t.s[i]]; im.data[4 * i] = q[0]; im.data[4 * i + 1] = q[1]; im.data[4 * i + 2] = q[2]; im.data[4 * i + 3] = 255 }
  c.putImageData(im, 0, 0)
  t.cv = cv
  return t
}
export function paintMap(cv, tiles, cam) {
  const [c, w, h] = size(cv), V = view(w, h, cam)
  c.clearRect(0, 0, w, h); c.imageSmoothingQuality = 'high'
  for (const t of tiles) c.drawImage(t.cv, V.X(t.x0), V.Y(t.v1), (t.x1 - t.x0) * V.s, (t.v1 - t.v0) * V.s)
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
  c.beginPath(); for (const q of orbit) c.lineTo(...P(q)); c.closePath()
  c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = 6; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke()
  if (!r) return
  const a = r.on.path, L = a.length - 1, p0 = a[Math.max(0, L - 1)], p = P([p0[0] + (a[L][0] - p0[0]) * mix, p0[1] + (a[L][1] - p0[1]) * mix])
  trail(c, V, a, p, 'rgba(0,0,0,.8)', 1.5, 8); trail(c, V, a, p, ON, 1.5, 3)
  dot(c, p, 11, '#000'); dot(c, p, 8, '#fff')
  const age = (now - r.born) / 700
  if (age < 1) { c.globalAlpha = 1 - age; c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(...P(r.start), 6 + 46 * age, 0, 7); c.stroke(); c.globalAlpha = 1 }
}

// position against time, newest on the right, one faint rule per forcing period
export function paintWave(cv, path, k, mix, colour) {
  const [c, w, h] = size(cv), SPAN = 9 * N, L = path.length - 1, X = i => w - 8 - (L - i - (1 - mix)) * (w - 8) / SPAN, Y = x => h / 2 - x * (h / 2 - 6) / 1.75
  c.clearRect(0, 0, w, h)
  c.strokeStyle = 'rgba(255,255,255,.13)'; c.lineWidth = 1
  for (let i = L - k % N; X(i) > 0; i -= N) { c.beginPath(); c.moveTo(X(i), 0); c.lineTo(X(i), h); c.stroke() }
  c.save(); c.beginPath(); c.rect(0, 0, w - 8, h); c.clip()
  c.strokeStyle = colour; c.lineWidth = 2.2; c.beginPath()
  for (let i = L; i >= Math.max(0, L - SPAN); i -= 2) c.lineTo(X(i), Y(path[i][0]))
  c.stroke(); c.restore()
  const p = path[Math.max(0, L - 1)][0]; dot(c, [w - 8, Y(p + (path[L][0] - p) * mix)], 4, colour)
}
