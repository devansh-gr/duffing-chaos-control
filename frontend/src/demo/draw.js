import { N } from '../sim.js'
import { SPAN, NONE } from './world.js'

export const INK = '#111', SOFT = '#555', HAIR = '#E3E3E3', BAND = '#D5D8DC', COLOR = ['#111', '#C8511B', '#2B4C9B']   // none, SAC, LQR: the paper's colours
const FONT = "15px 'Latin Modern Roman', 'STIX Two Text', Charter, Georgia, 'Times New Roman', serif"
const XR = 1.85                                         // both pictures share this position axis

export function fit(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
  const c = cv.getContext('2d')
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h)
  c.font = FONT; c.lineCap = 'round'; c.lineJoin = 'round'
  return [c, w, h]
}
const text = (c, s, x, y, align = 'left', fill = SOFT) => { c.textAlign = align; c.lineWidth = 4; c.strokeStyle = '#fff'; c.strokeText(s, x, y); c.fillStyle = fill; c.fillText(s, x, y) }
function arrow(c, x, y, len, color, width, head) {
  if (Math.abs(len) < 1) return
  head = Math.min(head, Math.abs(len) * 0.7)
  const s = Math.sign(len), tip = x + len
  c.strokeStyle = c.fillStyle = color; c.lineWidth = width
  c.beginPath(); c.moveTo(x, y); c.lineTo(tip - s * head * 0.8, y); c.stroke()
  c.beginPath(); c.moveTo(tip, y); c.lineTo(tip - s * head, y - head * 0.62); c.lineTo(tip - s * head, y + head * 0.62); c.fill()
}

// the ball on the rocking energy landscape U(x, t) = a x^2/2 + b x^4/4 - g x cos(wt), and its path on the paper below
export function drawBall(cv, W, st) {
  const [c, w, h] = fit(cv), { a, b, g } = W.ctx.prm, top = h * 0.4, s = Math.min(w / (2 * XR), 230), X = x => w / 2 + x * s
  const U = x => a * x * x / 2 + b * x ** 4 / 4 - g * x * Math.cos(2 * Math.PI * st.k / N), Y = u => top * 0.6 - u * top * 0.4
  const color = COLOR[W.who()], px = X(st.x), r = 13

  // paper: rules once per forcing period, the target path as a wide band, then what the ball did
  const y0 = top + 26, dy = (h - y0) / (SPAN * N), H = W.hist, L = H.length - 1, frac = st.k - W.lane.k   // frac <= 0
  const Yt = i => y0 + (L - i + frac) * dy
  c.strokeStyle = HAIR; c.lineWidth = 1
  for (let i = L - (W.lane.k % N); i > 0; i -= N) { const y = Yt(i); if (y > y0) { c.beginPath(); c.moveTo(X(-XR), y); c.lineTo(X(XR), y); c.stroke() } }
  c.save(); c.beginPath(); c.rect(0, y0, w, h - y0); c.clip()
  c.strokeStyle = BAND; c.lineWidth = 11; c.beginPath()
  for (let i = L; i >= 0; i -= 4) c.lineTo(X(H[i][1]), Yt(i))
  c.stroke()
  c.lineWidth = 3
  for (let i = L; i > 0;) {
    const m = H[i][3]; c.strokeStyle = COLOR[m]; c.beginPath(); c.moveTo(X(H[i][0]), Yt(i))
    do { i = Math.max(0, i - 3); c.lineTo(X(H[i][0]), Yt(i)) } while (i > 0 && H[i][3] === m)
    c.stroke()
  }
  const fade = c.createLinearGradient(0, h - 60, 0, h); fade.addColorStop(0, 'rgba(255,255,255,0)'); fade.addColorStop(1, '#fff')
  c.fillStyle = fade; c.fillRect(0, h - 60, w, 60)
  c.restore()

  // ground
  c.beginPath(); c.moveTo(X(-XR), y0)
  for (let x = -XR; x <= XR + 1e-9; x += XR / 80) c.lineTo(X(x), Math.min(y0 - 8, Y(U(x))))
  c.lineTo(X(XR), y0 - 8); c.lineTo(X(-XR), y0 - 8); c.closePath()
  c.fillStyle = '#ECEEF0'; c.fill()
  c.beginPath(); for (let x = -XR; x <= XR + 1e-9; x += XR / 80) c.lineTo(X(x), Y(U(x)))
  c.strokeStyle = INK; c.lineWidth = 2; c.stroke()

  // pen line, ball, push
  const slope = (Y(U(st.x + 0.01)) - Y(U(st.x - 0.01))) / (0.02 * s), n = Math.hypot(1, slope), bx = px + slope / n * r, by = Y(U(st.x)) - r / n
  c.strokeStyle = color; c.lineWidth = 1; c.setLineDash([2, 5]); c.beginPath(); c.moveTo(px, by + r + 4); c.lineTo(px, y0); c.stroke(); c.setLineDash([])
  c.fillStyle = color; c.beginPath(); c.arc(px, y0, 5, 0, 7); c.fill()
  c.beginPath(); c.arc(bx, by, r, 0, 7); c.fill()
  const u = W.lane.u[0] / W.ctx.umax * st.fade
  arrow(c, bx + Math.sign(u) * (r + 6), by, u * 64, color, Math.min(5, Math.abs(u) * 40), 13)
  text(c, 'latest', X(-XR) + 2, y0 + 20); text(c, 'earlier', X(-XR) + 2, h - 12)
}

// the control map: at every position and speed, which way the controller would push now
export function drawMap(cv, W, st) {
  const [c, w, h] = fit(cv), VR = 1.3, bot = 26, s = Math.min(w / (2 * XR), 230), X = x => w / 2 + x * s, Yv = v => (h - bot) / 2 - v * (h - bot) / (2 * VR)
  const k = Math.floor(st.k), step = Math.max(24, s * 0.135), nx = Math.floor(XR * s / step), ny = Math.floor((h - bot) / 2 / (step * 0.8))
  for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++) {
    const x = i * step / s, py = (h - bot) / 2 + j * step * 0.8, v = -(py - (h - bot) / 2) * 2 * VR / (h - bot)
    if (st.fade < 0.02) { c.fillStyle = '#C4C8CC'; c.fillRect(X(x) - 1, py - 1, 2, 2); continue }
    const [u, m] = W.push(x, v, k), len = u * step * 0.8 * st.fade
    c.globalAlpha = m === 2 ? 1 : 0.5
    if (Math.abs(len) < 2) { c.fillStyle = COLOR[m]; c.fillRect(X(x) - 1, py - 1, 2, 2) } else arrow(c, X(x) - len / 2, py, len, COLOR[m], 1.6, 5.5)
  }
  c.globalAlpha = 1
  c.strokeStyle = BAND; c.lineWidth = 8; c.beginPath()
  for (const [x, v] of W.ctx.orbit) c.lineTo(X(x), Yv(v))
  c.closePath(); c.stroke()
  const [xs, vs] = W.ctx.orbit[k % N]
  c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 2; c.beginPath(); c.arc(X(xs), Yv(vs), 9, 0, 7); c.fill(); c.stroke()
  const H = W.hist, L = H.length - 1, len = Math.round(N * 0.6)
  c.lineCap = 'butt'
  for (let i = L; i > L - len; i -= 3) {
    c.globalAlpha = (1 - (L - i) / len) ** 1.5; c.strokeStyle = COLOR[H[i][3]]; c.lineWidth = 3
    c.beginPath(); c.moveTo(X(H[i][0]), Yv(H[i][4])); c.lineTo(X(H[i - 3][0]), Yv(H[i - 3][4])); c.stroke()
  }
  c.globalAlpha = 1; c.fillStyle = COLOR[W.who()]; c.beginPath(); c.arc(X(st.x), Yv(st.v), 7, 0, 7); c.fill()
  text(c, 'position →', X(XR) - 4, h - 6, 'right'); text(c, 'speed ↑', X(-XR) + 2, 16)
}

// the push that was actually used, with its limit
export function drawPush(cv, W, st) {
  const [c, w, h] = fit(cv), H = W.hist, L = H.length - 1, mid = h / 2, amp = h / 2 - 16, X = i => w - 8 - (L - i + st.k - W.lane.k) * (w - 8) / (SPAN * N)
  c.strokeStyle = HAIR; c.lineWidth = 1; c.beginPath(); c.moveTo(0, mid); c.lineTo(w, mid); c.stroke()
  c.strokeStyle = SOFT; c.setLineDash([2, 5]); for (const y of [mid - amp, mid + amp]) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke() } c.setLineDash([])
  for (let i = L; i > 0;) {
    const m = H[i][3], from = i
    c.beginPath(); c.moveTo(X(i), mid)
    do { c.lineTo(X(i), mid - H[i][2] / W.ctx.umax * amp); i = Math.max(0, i - 2) } while (i > 0 && H[i][3] === m)
    if (m === NONE) continue
    c.lineTo(X(i), mid); c.closePath(); c.globalAlpha = 0.28; c.fillStyle = COLOR[m]; c.fill(); c.globalAlpha = 1
    c.beginPath(); for (let j = from; j > i; j -= 2) c.lineTo(X(j), mid - H[j][2] / W.ctx.umax * amp)
    c.strokeStyle = COLOR[m]; c.lineWidth = 1.6; c.stroke()
  }
  text(c, 'limit', 2, mid - amp + 5)
}
