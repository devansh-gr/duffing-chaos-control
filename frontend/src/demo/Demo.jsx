import { useEffect, useRef, useState } from 'react'
import { makeRun, settling, look, inside, N, XM, VM } from './world.js'
import { makeSolver } from './solver.js'
import { paintMap, paintRun, paintTile, paintWave, view, shade, table, ON, OFF } from './draw.js'

const BASE = import.meta.env.BASE_URL, SECONDS = 1.4, ZMAX = 60          // wall time of one forcing period, largest zoom
const ramp = `linear-gradient(90deg, ${Array.from({ length: 11 }, (_, i) => `rgb(${shade(i * 20)})`).join(', ')})`

async function load() {
  const [preset, img] = await Promise.all([fetch(`${BASE}preset_default.json`).then(r => r.json()), new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('the map is missing')); i.src = `${BASE}start_map.png` })])
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
  const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0)
  const d = c.getImageData(0, 0, img.width, img.height).data
  return { preset, tiles: [paintTile({ x0: -XM, x1: XM, v0: -VM, v1: VM, W: img.width, H: img.height }, Uint8Array.from({ length: d.length / 4 }, (_, i) => d[4 * i]))] }
}

export default function Demo() {
  const map = useRef(null), fx = useRef(null), wave = useRef(null), tip = useRef(null)
  const data = useRef(null), run = useRef(null), cam = useRef({ x: 0, v: 0, z: 1 }), goal = useRef({ x: 0, v: 0, z: 1 }), dirty = useRef(true), moved = useRef(-1e9), touch = useRef(new Map()), dragged = useRef(false), hover = useRef(null)
  const [read, setRead] = useState(null), [dim, setDim] = useState(false), [err, setErr] = useState(null), [box, setBox] = useState(null)

  const under = (x, v) => { const t = data.current.tiles.findLast(t => inside(t, x, v)); return t ? look(t, x, v) : [x, v] }
  const start = (x, v) => {
    if (!data.current) return
    const q = under(x, v)                                           // the exact state that the map scored
    run.current = Object.assign(makeRun(data.current.preset, ...q), { start: q, born: performance.now() })
    moved.current = -1e9
  }

  // the camera glides to its goal; the solver is asked for the window at the goal
  const zmin = () => data.current?.solver ? 0.5 : 1
  const aim = g => {
    const w = fx.current.clientWidth, h = fx.current.clientHeight
    if (!data.current || !w) return
    g.z = Math.max(zmin(), Math.min(data.current.solver ? ZMAX : 8, g.z))
    const half = z => { const { s } = view(w, h, { x: 0, v: 0, z }); return [w / 2 / s, h / 2 / s] }, [X, Y] = half(zmin()), [hx, hy] = half(g.z)
    g.x = Math.max(hx - X, Math.min(X - hx, g.x)); g.v = Math.max(hy - Y, Math.min(Y - hy, g.v))
    goal.current = g; dirty.current = true; tip.current.hidden = true
    data.current.solver?.show({ x0: g.x - hx, x1: g.x + hx, v0: g.v - hy, v1: g.v + hy }, w, h)
  }
  const glide = dt => {
    const c = cam.current, g = goal.current, k = 1 - Math.exp(-dt / 70), z = c.z * (g.z / c.z) ** k
    const f = Math.abs(g.z / c.z - 1) < 1e-4 ? k : (1 / z - 1 / c.z) / (1 / g.z - 1 / c.z)        // the point under the pointer stays put
    cam.current = { x: c.x + (g.x - c.x) * f, v: c.v + (g.v - c.v) * f, z }
    const { s } = view(fx.current.clientWidth, fx.current.clientHeight, g)
    if (Math.abs(g.z / z - 1) < 1e-4 && Math.hypot(g.x - cam.current.x, g.v - cam.current.v) * s < 0.1) { cam.current = { ...g }; return false }
    return true
  }
  const zoom = (f, px, py) => {
    const w = fx.current.clientWidth, h = fx.current.clientHeight, g = goal.current
    px ??= w / 2; py ??= h / 2
    const [x, v] = view(w, h, g).at(px, py), z = Math.max(zmin(), Math.min(ZMAX, g.z * f)), k = g.z / z
    aim({ x: x + (g.x - x) * k, v: v + (g.v - v) * k, z })
  }
  const pan = (dx, dy, now) => {
    const { s } = view(fx.current.clientWidth, fx.current.clientHeight, goal.current), g = goal.current
    aim({ x: g.x - dx / s, v: g.v + dy / s, z: g.z })
    if (now && Math.abs(cam.current.z / g.z - 1) < 1e-3) cam.current = { ...goal.current }           // a drag follows the hand exactly
  }
  const reset = () => aim({ x: 0, v: 0, z: 1 })
  const add = t => {                                                    // keep the base and the ten newest tiles, coarse ones underneath
    const d = data.current, all = [...d.tiles.slice(1), { ...t, born: performance.now() }].sort((a, b) => b.born - a.born)
    all.splice(10).forEach(o => o.cv.close?.())
    d.tiles = [d.tiles[0], ...all.sort((a, b) => (b.x1 - b.x0) / b.W - (a.x1 - a.x0) / a.W)]
    dirty.current = true
  }

  useEffect(() => {
    let raf, last = null, acc = 0, stat = 0, dead = false
    const ro = new ResizeObserver(() => aim({ ...goal.current })), top = fx.current
    const wheel = e => { e.preventDefault(); const b = top.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.002)), e.clientX - b.left, e.clientY - b.top) }
    const frame = t => {
      raf = requestAnimationFrame(frame)
      const dt = last === null ? 16 : t - last
      if (dirty.current) {
        const moving = glide(dt), c = cam.current, V = view(fx.current.clientWidth, fx.current.clientHeight, c), fading = paintMap(map.current, data.current.tiles, c, performance.now())
        const [x0, v1] = V.at(0, 0), [x1, v0] = V.at(fx.current.clientWidth, fx.current.clientHeight)
        setBox({ x0, x1, v0, v1, z: c.z })
        dirty.current = moving || fading
      }
      acc += last === null ? 0 : Math.min(0.05, (t - last) / 1000) * N / SECONDS
      last = t
      if (hover.current) { label(hover.current); hover.current = null }
      const r = run.current
      while (acc >= 1) { r?.step(); acc-- }
      paintRun(fx.current, data.current.orbit, r, acc, cam.current, performance.now())
      if (r) paintWave(wave.current, [[r.off.path, OFF], [r.on.path, ON]], r.k, acc)
      if (t - stat > 100) { stat = t; setRead(r && { t: r.k / N, caught: r.caught }); const idle = t - moved.current > 1500; setDim(!!r && idle && cam.current.z < 3); if (idle) tip.current.hidden = true }
    }
    top.addEventListener('wheel', wheel, { passive: false })
    load().then(d => {
      if (dead) return
      d.orbit = d.preset.orbits.find(o => o.id === 'P1-C').samples
      data.current = d; ro.observe(map.current); raf = requestAnimationFrame(frame)
      makeSolver(d.preset, table, add).then(s => { if (dead) return s?.end(); d.solver = s; aim({ ...goal.current }) })
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) start(-1.12, 0.62)
    }).catch(e => setErr(e.message))
    return () => { dead = true; cancelAnimationFrame(raf); data.current?.solver?.end(); ro.disconnect(); top.removeEventListener('wheel', wheel) }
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
      pan((p[0] - was[0]) / T.size, (p[1] - was[1]) / T.size, true)
      T.set(e.pointerId, p)
      return
    }
    if (e.pointerType !== 'mouse') return
    hover.current = p                                                   // labelled on the next frame
  }
  const label = p => {
    const w = fx.current.clientWidth, s = settling(data.current.preset, ...under(...view(w, fx.current.clientHeight, cam.current).at(...p)))
    tip.current.textContent = s === null ? 'over 20 periods' : `${s.toFixed(1)} periods`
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
        <p>Click a point to simulate it. The controller moves it onto the white orbit.</p>
        <p className="count" role="status" data-caught={caught}><b>{read ? (caught ? read.caught : read.t).toFixed(1) : '0.0'}</b>{caught ? 'periods to settle' : 'periods elapsed'}</p>
        <section>
          <canvas ref={wave} role="img" aria-label="Position over time with control and without control, from the same initial state" />
          <p className="key"><span className="on">with control</span><span>without</span></p>
        </section>
        <div className="scale"><i style={{ background: ramp }} /><i className="never" /><span>0</span><span>20 periods to settle</span><span>&gt; 20</span></div>
        <a href={BASE}>Read the paper</a>
      </aside>
    </main>
  )
}
