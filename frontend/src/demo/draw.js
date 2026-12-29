import { N, NX, NV, XM, VM } from './world.js'

export const ON = '#8CF4FF', OFF = '#C9C6D2'
const STOPS = [[0, 0, 4], [27, 12, 65], [74, 12, 107], [120, 28, 109], [165, 44, 96], [207, 68, 70], [237, 105, 37], [251, 155, 6], [252, 255, 164]]   // inferno
export const colour = t => {                            // t = 1 caught at once, 0 not caught
  const q = Math.max(0, Math.min(0.9999, t)) * (STOPS.length - 1), i = Math.floor(q), f = q - i
  return STOPS[i].map((c, j) => Math.round(c + (STOPS[i + 1][j] - c) * f))
}
export const shade = s => s === 255 ? [0, 0, 4] : colour(0.12 + 0.88 * (1 - s / 200) ** 1.15)     // s in tenths of a period, 0 to 200

export function size(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
  const c = cv.getContext('2d')
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.lineJoin = 'round'
  return [c, w, h]
}
// the grid always covers the picture, with one scale for both axes
export function view(w, h) {
  const s = Math.max(w / (2 * XM), h / (2 * VM))
  return { s, X: x => w / 2 + x * s, Y: v => h / 2 - v * s, at: (px, py) => [(px - w / 2) / s, (h / 2 - py) / s] }
}

export function paintMap(cv, settle) {
  const tile = document.createElement('canvas'); tile.width = NX; tile.height = NV
  const t = tile.getContext('2d'), im = t.createImageData(NX, NV)
  for (let i = 0; i < settle.length; i++) { const [r, g, b] = shade(settle[i]); im.data.set([r, g, b, 255], 4 * i) }
  t.putImageData(im, 0, 0)
  const [c, w, h] = size(cv), V = view(w, h)
  c.imageSmoothingEnabled = false
  c.drawImage(tile, V.X(-XM), V.Y(VM), 2 * XM * V.s, 2 * VM * V.s)
}

function trail(c, V, path, head, colour, recent, old, width) {
  const L = path.length - 1, CH = 32
  c.lineCap = 'butt'; c.strokeStyle = colour
  for (let b = L; b > 0; b -= CH) {
    const age = (L - b) / N, a = Math.max(age < recent ? 1 - age / recent * (1 - old) : old * (1 - (age - recent) / 13), 0)
    if (a < 0.02) break
    c.beginPath(); c.moveTo(...(b === L ? head : [V.X(path[b][0]), V.Y(path[b][1])]))
    for (let i = b - (b === L ? 0 : 2); i >= Math.max(0, b - CH); i -= 2) c.lineTo(V.X(path[i][0]), V.Y(path[i][1]))
    c.globalAlpha = a; c.lineWidth = width; c.stroke()
  }
  c.globalAlpha = 1
}
const dot = (c, p, r, fill) => { c.fillStyle = fill; c.beginPath(); c.arc(...p, r, 0, 7); c.fill() }

export function paintRuns(cv, orbit, runs, mix, hover, now) {
  const [c, w, h] = size(cv), V = view(w, h), P = q => [V.X(q[0]), V.Y(q[1])]
  c.clearRect(0, 0, w, h)
  c.beginPath(); for (const q of orbit) c.lineTo(...P(q)); c.closePath()
  c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 6; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke()

  const at = a => { const L = a.path.length - 1, p = a.path[Math.max(0, L - 1)], q = a.path[L]; return P([p[0] + (q[0] - p[0]) * mix, p[1] + (q[1] - p[1]) * mix]) }
  runs.forEach((r, i) => {
    const last = i === runs.length - 1, p = at(r.on)
    if (last) {
      const g = at(r.off)
      trail(c, V, r.off.path, g, 'rgba(0,0,0,.8)', 0.8, 0.16, 5); trail(c, V, r.off.path, g, OFF, 0.8, 0.22, 2)
      dot(c, g, 8, '#000'); dot(c, g, 6, OFF)
      trail(c, V, r.on.path, p, 'rgba(0,0,0,.85)', 1.6, 0.3, 8)
      c.shadowColor = ON; c.shadowBlur = 14; trail(c, V, r.on.path, p, ON, 1.6, 0.4, 3); c.shadowBlur = 0
    } else trail(c, V, r.on.path.slice(-90), p, ON, 0.35, 0, 3)
    c.shadowColor = ON; c.shadowBlur = last ? 26 : 12; dot(c, p, last ? 9 : 6, '#fff'); c.shadowBlur = 0
    if (last) {
      const u = r.on.lane.u[0] / r.on.lane.ctx.umax                  // the push, as a jet on the side it pushes from
      if (Math.abs(u) > 0.08) { const d = -Math.sign(u); c.fillStyle = '#fff'; c.globalAlpha = 0.9; c.beginPath(); c.moveTo(p[0] + d * 12, p[1] - 5); c.lineTo(p[0] + d * (12 + 30 * Math.abs(u)), p[1]); c.lineTo(p[0] + d * 12, p[1] + 5); c.fill(); c.globalAlpha = 1 }
      const age = (now - r.born) / 700, o = P(r.start)
      c.strokeStyle = '#fff'
      if (age < 1) { c.globalAlpha = 1 - age; c.lineWidth = 2; c.beginPath(); c.arc(...o, 6 + 46 * age, 0, 7); c.stroke(); c.globalAlpha = 1 }
    }
  })
  if (hover) { c.lineWidth = 4; c.strokeStyle = 'rgba(0,0,0,.6)'; c.beginPath(); c.arc(...hover, 12, 0, 7); c.stroke(); c.lineWidth = 1.5; c.strokeStyle = '#fff'; c.stroke() }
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
