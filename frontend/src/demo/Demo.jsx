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
    tip.current.textContent = s === 255 ? 'not caught in 25 periods' : `caught in ${(s / 10).toFixed(1)} periods`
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
          aria-label="Map of starting positions and speeds. Click a point to start the system there, or press Enter for a random start." />
        <span ref={tip} className="tip" hidden />
        <span className="axis x">starting position →</span><span className="axis y">starting speed →</span>
      </div>
      <aside>
        <h1>Controlling chaos with tiny pushes</h1>
        <p>Every point on this map is one way to start a chaotic system. <strong>Click anywhere to start it there.</strong> The controller then nudges it onto the white loop.</p>
        <div className="scale">
          <i style={{ background: ramp }} /><i className="never" />
          <span>caught at once</span><span>after 20 periods</span><span>not yet</span>
        </div>
        <p className="count" role="status" data-caught={caught}><b>{read ? (caught ? read.caught : read.t).toFixed(1) : '0.0'}</b><span>{caught ? <>periods to catch it.<br />Now it repeats.</> : <>periods so far.<br />Still steering.</>}</span></p>
        <section><h2 className="on">With control</h2><canvas ref={wOn} role="img" aria-label="Position over time with control" /></section>
        <section><h2>Same start, no control</h2><canvas ref={wOff} role="img" aria-label="Position over time without control" /></section>
        <p className="small">The push is never more than 6% of the force that drives the system. A neural network steers from far away, and classical control takes over near the white loop. <a href={BASE}>Read the paper</a></p>
      </aside>
    </main>
  )
}
