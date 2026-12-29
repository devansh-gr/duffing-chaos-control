import { useEffect, useRef, useState } from 'react'
import { makeRun, settling, cell, N } from './world.js'
import { makeMap, paintMap, paintRun, paintMotion, view, shade } from './draw.js'

const BASE = import.meta.env.BASE_URL, SECONDS = 1.4                   // wall time of one forcing period
const ramp = `linear-gradient(90deg, ${Array.from({ length: 11 }, (_, i) => `rgb(${shade(i * 20)})`).join(', ')})`

async function load() {
  const [preset, img] = await Promise.all([fetch(`${BASE}preset_default.json`).then(r => r.json()), new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('the map is missing')); i.src = `${BASE}start_map.png` })])
  return { preset, map: makeMap(img), orbit: preset.orbits.find(o => o.id === 'P1-C').samples }
}

export default function Demo() {
  const map = useRef(null), fx = useRef(null), mOn = useRef(null), mOff = useRef(null), tip = useRef(null)
  const data = useRef(null), run = useRef(null), moved = useRef(-1e9), hover = useRef(null)
  const [read, setRead] = useState(null), [err, setErr] = useState(null)

  const start = (x, v) => {
    if (!data.current) return
    const q = cell(data.current.map, x, v)                             // the exact state that the map scored
    run.current = Object.assign(makeRun(data.current.preset, ...q), { start: q, born: performance.now() })
    moved.current = -1e9
  }

  useEffect(() => {
    let raf, last = null, acc = 0, stat = 0, dead = false
    const ro = new ResizeObserver(() => paintMap(map.current, data.current.map))
    const frame = t => {
      raf = requestAnimationFrame(frame)
      acc += last === null ? 0 : Math.min(0.05, (t - last) / 1000) * N / SECONDS
      last = t
      if (hover.current) { label(hover.current); hover.current = null }
      const r = run.current
      while (acc >= 1) { r?.step(); acc-- }
      paintRun(fx.current, data.current.orbit, r, acc, performance.now())
      if (r) { paintMotion(mOff.current, r.off.path, r.k, null); paintMotion(mOn.current, r.on.path, r.k, r.caught === null ? null : r.caught * N) }
      if (t - stat > 100) { stat = t; setRead(r && { t: r.k / N, caught: r.caught }); if (t - moved.current > 1500) tip.current.hidden = true }
    }
    load().then(d => {
      if (dead) return
      data.current = d; ro.observe(map.current); raf = requestAnimationFrame(frame)
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) start(-1.12, 0.62)
    }).catch(e => setErr(e.message))
    return () => { dead = true; cancelAnimationFrame(raf); ro.disconnect() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const at = e => { const b = fx.current.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] }
  const state = p => view(fx.current.clientWidth, fx.current.clientHeight).at(...p)
  const move = e => { if (data.current && e.pointerType === 'mouse') { moved.current = performance.now(); hover.current = at(e) } }      // labelled on the next frame
  const leave = () => { hover.current = null; tip.current.hidden = true }
  const label = p => {
    const s = settling(data.current.preset, ...cell(data.current.map, ...state(p)))
    tip.current.textContent = s === null ? 'over 20 cycles' : `${s.toFixed(1)} cycles`
    tip.current.style.transform = `translate(${p[0] > fx.current.clientWidth - 130 ? p[0] - 118 : p[0] + 16}px, ${Math.max(6, p[1] - 36)}px)`
    tip.current.hidden = false
  }
  const key = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start((Math.random() - 0.5) * 3.6, (Math.random() - 0.5) * 2) } }

  if (err) return <main><p>The demo could not load: {err}. <a href={BASE}>Back to the paper</a></p></main>
  const caught = read?.caught != null
  return (
    <main>
      <header>
        <h1>controlling chaos with a small force</h1>
        <a href={BASE}>read the paper</a>
        <p>click a starting position (across) and velocity (up). a small force then moves it onto the white loop.</p>
      </header>
      <div className="stage">
        <canvas ref={map} aria-hidden="true" />
        <canvas ref={fx} className="fx" role="button" tabIndex={0} onClick={e => start(...state(at(e)))} onKeyDown={key} onPointerMove={move} onPointerLeave={leave}
          aria-label="Heat map of settling time against starting position and velocity. Click a point to simulate it, or press Enter for a random one." />
        <span ref={tip} className="tip" hidden />
      </div>
      <div className="under">
        <span role="status">{caught ? `settled after ${read.caught.toFixed(1)} cycles` : `${(read?.t ?? 0).toFixed(1)} cycles, not settled yet`}</span>
        <span className="scale">settles fast <i style={{ background: ramp }} /> slow</span>
      </div>
      <section>
        <div><canvas ref={mOff} aria-hidden="true" /><p>without control<br /><span>the motion does not settle</span></p></div>
        <div><canvas ref={mOn} aria-hidden="true" /><p>with control<br /><span>{caught ? 'it repeats the same loop' : 'moving to the loop'}</span></p></div>
      </section>
    </main>
  )
}
