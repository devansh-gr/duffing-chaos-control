import { useEffect, useRef, useState } from 'react'
import { makeRun, cell, centre, N, NX } from './world.js'
import { paintMap, paintRuns, paintWave, view, shade, ON, OFF } from './draw.js'

const BASE = import.meta.env.BASE_URL, SECONDS = 1.4, MANY = 8          // wall time of one forcing period, runs kept on the map
const ramp = `linear-gradient(90deg, ${Array.from({ length: 11 }, (_, i) => `rgb(${shade(i * 20)})`).join(', ')})`

async function load() {
  const [preset, img] = await Promise.all([fetch(`${BASE}preset_default.json`).then(r => r.json()), new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('the map is missing')); i.src = `${BASE}start_map.png` })])
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
  const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0)
  const d = c.getImageData(0, 0, img.width, img.height).data
  return { preset, settle: Uint8Array.from({ length: d.length / 4 }, (_, i) => d[4 * i]) }
}

export default function Demo() {
  const map = useRef(null), fx = useRef(null), wOn = useRef(null), wOff = useRef(null), tip = useRef(null)
  const data = useRef(null), runs = useRef([]), hover = useRef(null), moved = useRef(0)
  const [read, setRead] = useState(null), [dim, setDim] = useState(false), [err, setErr] = useState(null)

  const start = (x, v) => {
    if (!data.current) return
    const [i, j] = cell(x, v), at = centre(i, j)                        // the exact start that the map scored
    const r = makeRun(data.current.preset, ...at)
    Object.assign(r, { start: at, born: performance.now() })
    runs.current = [...runs.current.slice(1 - MANY), r]
    moved.current = -1e9
  }

  useEffect(() => {
    let raf, last = null, acc = 0, stat = 0, dead = false
    const paint = () => data.current && paintMap(map.current, data.current.settle)
    const ro = new ResizeObserver(paint)
    const frame = t => {
      raf = requestAnimationFrame(frame)
      acc += last === null ? 0 : Math.min(0.05, (t - last) / 1000) * N / SECONDS
      last = t
      while (acc >= 1) { runs.current.forEach(r => r.step()); acc-- }
      paintRuns(fx.current, data.current.orbit, runs.current, acc, hover.current, performance.now())
      const r = runs.current.at(-1)
      if (r) { paintWave(wOn.current, r.on.path, r.k, acc, ON); paintWave(wOff.current, r.off.path, r.k, acc, OFF) }
      if (t - stat > 100) { stat = t; setRead(r && { t: r.k / N, caught: r.caught }); const idle = t - moved.current > 1500; setDim(!!r && idle); if (idle) tip.current.hidden = true }
    }
    load().then(d => {
      if (dead) return
      d.orbit = d.preset.orbits.find(o => o.id === 'P1-C').samples
      data.current = d; ro.observe(map.current); raf = requestAnimationFrame(frame)
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) start(-1.12, 0.62)
    }).catch(e => setErr(e.message))
    return () => { dead = true; cancelAnimationFrame(raf); ro.disconnect() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const spot = e => {
    const b = fx.current.getBoundingClientRect(), p = [e.clientX - b.left, e.clientY - b.top]
    return { p, q: view(b.width, b.height).at(...p), b }
  }
  const move = e => {
    if (e.pointerType !== 'mouse' || !data.current) return
    const { p, q, b } = spot(e), [i, j] = cell(...q), s = data.current.settle[j * NX + i]
    hover.current = p; moved.current = performance.now()
    tip.current.textContent = s === 255 ? 'does not settle within 20 periods' : `settles in ${(s / 10).toFixed(1)} periods`
    tip.current.style.transform = `translate(${p[0] > b.width - 210 ? p[0] - 196 : p[0] + 20}px, ${Math.max(6, p[1] - 38)}px)`
    tip.current.hidden = false
  }
  const leave = () => { hover.current = null; tip.current.hidden = true }
  const key = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start((Math.random() - 0.5) * 3.6, (Math.random() - 0.5) * 2) } }

  if (err) return <main className="broken"><p>The demo could not load: {err}. <a href={BASE}>Back to the paper</a></p></main>
  const caught = read?.caught != null
  return (
    <main>
      <div className="stage">
        <canvas ref={map} className={dim ? 'map dim' : 'map'} aria-hidden="true" />
        <canvas ref={fx} className="fx" role="button" tabIndex={0} onClick={e => start(...spot(e).q)} onPointerMove={move} onPointerLeave={leave} onKeyDown={key}
          aria-label="Map of initial positions and velocities. Click a point to simulate that initial state, or press Enter for a random one." />
        <span ref={tip} className="tip" hidden />
        <span className="axis x">initial position →</span><span className="axis y">initial velocity →</span>
      </div>
      <aside>
        <h1>Controlling chaos with a small force</h1>
        <p>Each point is an initial position and velocity of a chaotic oscillator. <strong>Click a point to simulate it.</strong> The controller applies a small force to move it onto the target orbit, the white curve.</p>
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
