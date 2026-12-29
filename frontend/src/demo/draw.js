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
// One scale for both axes; the map just covers the picture.
export function view(w, h) {
  const s = Math.max(w / (2 * XM), h / (2 * VM))
  return { s, X: x => w / 2 + x * s, Y: v => h / 2 - v * s, at: (px, py) => [(px - w / 2) / s, (h / 2 - py) / s] }
}

// the grey levels of start_map.png (settling time in tenths of a period) turned into colours
export function makeMap(img) {
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
  const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0)
  const px = c.getImageData(0, 0, cv.width, cv.height), d = px.data, table = Array.from({ length: 256 }, (_, s) => shade(s))
  for (let i = 0; i < d.length; i += 4) [d[i], d[i + 1], d[i + 2]] = table[d[i]]
  c.putImageData(px, 0, 0)
  return cv
}
export function paintMap(cv, map) {
  const [c, w, h] = size(cv), V = view(w, h)
  c.imageSmoothingQuality = 'high'; c.drawImage(map, V.X(-XM), V.Y(VM), 2 * XM * V.s, 2 * VM * V.s)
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
export function paintRun(cv, orbit, r, mix, now) {
  const [c, w, h] = size(cv), V = view(w, h), P = q => [V.X(q[0]), V.Y(q[1])]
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
