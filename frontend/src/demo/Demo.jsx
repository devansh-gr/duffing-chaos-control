import { useEffect, useRef, useState } from 'react'
import { makeRun, settling, look, inside, N, XM, VM } from './world.js'
import { makeSolver } from './solver.js'
import { paintMap, paintRun, paintTile, paintWave, view, shade, ON, OFF } from './draw.js'

const BASE = import.meta.env.BASE_URL, SECONDS = 1.4, ZMAX = 60          // wall time of one forcing period, largest zoom
const ramp = `linear-gradient(90deg, ${Array.from({ length: 11 }, (_, i) => `rgb(${shade(i * 20)})`).join(', ')})`

async function load() {
  const [preset, img] = await Promise.all([fetch(`${BASE}preset_default.json`).then(r => r.json()), new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('the map is missing')); i.src = `${BASE}start_map.png` })])
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
  const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0)
  const d = c.getImageData(0, 0, img.width, img.height).data
  const base = paintTile({ x0: -XM, x1: XM, v0: -VM, v1: VM, W: img.width, H: img.height, s: Uint8Array.from({ length: d.length / 4 }, (_, i) => d[4 * i]) })
  return { preset, tiles: [base], solver: makeSolver(preset) }
}

export default function Demo() {
  const map = useRef(null), fx = useRef(null), wOn = useRef(null), wOff = useRef(null), tip = useRef(null)
  const data = useRef(null), run = useRef(null), cam = useRef({ x: 0, v: 0, z: 1 }), moved = useRef(-1e9), wait = useRef(0), touch = useRef(new Map()), dragged = useRef(false), hover = useRef(null)
  const [read, setRead] = useState(null), [dim, setDim] = useState(false), [err, setErr] = useState(null), [box, setBox] = useState(null)

  const under = (x, v) => { const t = data.current.tiles.findLast(t => inside(t, x, v)); return t ? look(t, x, v).q : [x, v] }
  const start = (x, v) => {
    if (!data.current) return
    const q = under(x, v)                                           // the exact state that the map scored
    run.current = Object.assign(makeRun(data.current.preset, ...q), { start: q, born: performance.now() })
    moved.current = -1e9
  }

  // redraw at once from the tiles we have, then compute the visible window: coarse first, then one cell per pixel
  const refresh = () => {
    const d = data.current, w = fx.current.clientWidth, h = fx.current.clientHeight
    if (!d || !w) return
    const c = cam.current, zmin = d.solver ? 0.5 : 1
    c.z = Math.max(zmin, Math.min(d.solver ? ZMAX : 8, c.z))
    const half = z => { const V = view(w, h, { x: 0, v: 0, z }); return [w / 2 / V.s, h / 2 / V.s] }
    const [X, Y] = half(Math.min(1, zmin)), [hx, hy] = half(c.z), keep = (a, m) => Math.max(-m, Math.min(m, a))
    c.x = keep(c.x, X - hx); c.v = keep(c.v, Y - hy)
    paintMap(map.current, d.tiles, c)
    const win = { x0: c.x - hx, x1: c.x + hx, v0: c.v - hy, v1: c.v + hy }
    setBox({ ...win, z: c.z })
    clearTimeout(wait.current)
    if (!d.solver) return
    d.solver.stop()
    wait.current = setTimeout(async () => {
      for (const f of [4, 1]) {
        const t = await d.solver.solve(win, Math.round(w / f), Math.round(h / f))
        if (!t) return
        d.tiles = [d.tiles[0], paintTile(t)]
        paintMap(map.current, d.tiles, cam.current)
      }
    }, 160)
  }
  const zoom = (f, px, py) => {
    const w = fx.current.clientWidth, h = fx.current.clientHeight, c = cam.current
    px ??= w / 2; py ??= h / 2
    const [x, v] = view(w, h, c).at(px, py), z = Math.max(data.current?.solver ? 0.5 : 1, Math.min(ZMAX, c.z * f)), k = c.z / z      // keep the point under the pointer still
    cam.current = { x: x + (c.x - x) * k, v: v + (c.v - v) * k, z }
    tip.current.hidden = true; refresh()
  }
  const pan = (dx, dy) => { const { s } = view(fx.current.clientWidth, fx.current.clientHeight, cam.current); cam.current.x -= dx / s; cam.current.v += dy / s; refresh() }
  const reset = () => { cam.current = { x: 0, v: 0, z: 1 }; refresh() }

  useEffect(() => {
    let raf, last = null, acc = 0, stat = 0, dead = false
    const ro = new ResizeObserver(refresh), top = fx.current
    const wheel = e => { e.preventDefault(); const b = top.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.002)), e.clientX - b.left, e.clientY - b.top) }
    const frame = t => {
      raf = requestAnimationFrame(frame)
      acc += last === null ? 0 : Math.min(0.05, (t - last) / 1000) * N / SECONDS
      last = t
      if (hover.current) { label(hover.current); hover.current = null }
      const r = run.current
      while (acc >= 1) { r?.step(); acc-- }
      paintRun(fx.current, data.current.orbit, r, acc, cam.current, performance.now())
      if (r) { paintWave(wOn.current, r.on.path, r.k, acc, ON); paintWave(wOff.current, r.off.path, r.k, acc, OFF) }
      if (t - stat > 100) { stat = t; setRead(r && { t: r.k / N, caught: r.caught }); const idle = t - moved.current > 1500; setDim(!!r && idle && cam.current.z < 3); if (idle) tip.current.hidden = true }
    }
    top.addEventListener('wheel', wheel, { passive: false })
    load().then(d => {
      if (dead) return
      d.orbit = d.preset.orbits.find(o => o.id === 'P1-C').samples
      data.current = d; ro.observe(map.current); raf = requestAnimationFrame(frame)
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) start(-1.12, 0.62)
    }).catch(e => setErr(e.message))
    return () => { dead = true; cancelAnimationFrame(raf); clearTimeout(wait.current); ro.disconnect(); top.removeEventListener('wheel', wheel) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const at = e => { const b = fx.current.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] }
  const down = e => { touch.current.set(e.pointerId, at(e)); if (touch.current.size === 1) dragged.current = false; fx.current.setPointerCapture(e.pointerId) }
  const move = e => {
    if (!data.current) return
    const p = at(e), T = touch.current, was = T.get(e.pointerId)
    moved.current = performance.now()
    if (was) {                                                          // one pointer pans, two pointers zoom
      if (!dragged.current && T.size === 1 && Math.hypot(p[0] - was[0], p[1] - was[1]) < 5) return
      dragged.current = true; tip.current.hidden = true
      const other = [...T].find(([id]) => id !== e.pointerId)?.[1], gap = q => Math.hypot(q[0] - other[0], q[1] - other[1])
      if (other) zoom(gap(p) / Math.max(1, gap(was)), (p[0] + other[0]) / 2, (p[1] + other[1]) / 2)
      pan((p[0] - was[0]) / T.size, (p[1] - was[1]) / T.size)
      T.set(e.pointerId, p)
      return
    }
    if (e.pointerType !== 'mouse') return
    hover.current = p                                                   // labelled on the next frame
  }
  const label = p => {
    const w = fx.current.clientWidth, s = settling(data.current.preset, ...under(...view(w, fx.current.clientHeight, cam.current).at(...p)))
    tip.current.textContent = s === null ? 'does not settle' : `${s.toFixed(1)} periods`
    tip.current.style.transform = `translate(${p[0] > w - 130 ? p[0] - 118 : p[0] + 16}px, ${Math.max(6, p[1] - 36)}px)`
    tip.current.hidden = false
  }
  const up = e => touch.current.delete(e.pointerId)
  const leave = () => { hover.current = null; tip.current.hidden = true }
  const click = e => { if (!dragged.current) start(...view(fx.current.clientWidth, fx.current.clientHeight, cam.current).at(...at(e))) }
  const key = e => {
    const act = { Enter: () => start((Math.random() - 0.5) * 3.6, (Math.random() - 0.5) * 2), '+': () => zoom(1.6), '=': () => zoom(1.6), '-': () => zoom(1 / 1.6), 0: reset, ArrowLeft: () => pan(60, 0), ArrowRight: () => pan(-60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60) }[e.key]
    if (act) { e.preventDefault(); act() }
  }
  const num = a => { const d = box.z < 3 ? 1 : box.z < 20 ? 2 : 3; return (Math.abs(a) < 10 ** -d / 2 ? 0 : a).toFixed(d).replace('-', '\u2212') }

  if (err) return <main className="broken"><p>The demo could not load: {err}. <a href={BASE}>Back to the paper</a></p></main>
  const caught = read?.caught != null
  return (
    <main>
      <figure>
        <div className="axis y">{box && <><span>{num(box.v0)}</span><span>initial velocity</span><span>{num(box.v1)}</span></>}</div>
        <div className="stage">
          <canvas ref={map} className={dim ? 'map dim' : 'map'} aria-hidden="true" />
          <canvas ref={fx} className={box?.z > 1.01 ? 'fx zoomed' : 'fx'} role="button" tabIndex={0} onClick={click} onKeyDown={key}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={leave}
            aria-label="Heat map of settling time against initial position and velocity. Click a point to simulate it, or press Enter for a random one. Plus and minus zoom, arrow keys pan, zero resets." />
          <span ref={tip} className="tip" hidden />
          <div className="zoom">
            {box && Math.abs(box.z - 1) > 0.01 && <button onClick={reset}>Reset</button>}
            <button onClick={() => zoom(1 / 1.6)} aria-label="Zoom out">{'\u2212'}</button><button onClick={() => zoom(1.6)} aria-label="Zoom in">+</button>
          </div>
        </div>
        <div className="axis x">{box && <><span>{num(box.x0)}</span><span>initial position</span><span>{num(box.x1)}</span></>}</div>
      </figure>
      <aside>
        <h1>Controlling chaos with a small force</h1>
        <p>Each point is an initial position and velocity of a chaotic oscillator. <strong>Click a point to simulate it. Scroll or pinch to zoom.</strong> The controller applies a small force to move it onto the target orbit, the white curve.</p>
        <div className="scale">
          <i style={{ background: ramp }} /><i className="never" />
          <span>settles at once</span><span>in 20 periods</span><span>does not</span>
        </div>
        <p className="count" role="status" data-caught={caught}><b>{read ? (caught ? read.caught : read.t).toFixed(1) : '0.0'}</b><span>{caught ? <>periods to settle.<br />Now on the target orbit.</> : <>periods elapsed.<br />Not settled yet.</>}</span></p>
        <section><h2 className="on">With control</h2><canvas ref={wOn} role="img" aria-label="Position over time with control" /></section>
        <section><h2>Same initial state, no control</h2><canvas ref={wOff} role="img" aria-label="Position over time without control" /></section>
        <p className="small">A period is one cycle of the driving force. The control force is at most 6% of the driving amplitude. A neural network computes it far from the target orbit, and linear feedback (LQR) computes it near the orbit. <a href={BASE}>Read the paper</a></p>
      </aside>
    </main>
  )
}
