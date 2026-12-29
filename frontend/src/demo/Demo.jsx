import { useEffect, useRef, useState } from 'react'
import { N } from '../sim.js'
import { makeWorld, NONE, SAC, QUIET, ROUGH } from './world.js'
import { drawBall, drawMap, drawPush } from './draw.js'

const BASE = import.meta.env.BASE_URL, SECONDS = 1.4   // wall time of one forcing period
const say = (who, n) => who === NONE ? 'No control. The motion never repeats.'
  : n >= 1 ? `On the path. It has repeated ${n === 1 ? 'once' : `${n} times in a row`}.`
  : who === SAC ? 'The neural network pushes it toward the path.' : 'Close to the path. Classical control takes over.'

export default function Demo() {
  const ball = useRef(null), map = useRef(null), push = useRef(null), world = useRef(null)
  const run = useRef(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)   // otherwise it starts with the switch
  const [on, setOn] = useState(false), [rough, setRough] = useState(0), [status, setStatus] = useState([NONE, 0]), [err, setErr] = useState(null)

  useEffect(() => {
    let raf, last = null, acc = 0, fade = 0, shown = '', since = 0, prev = null
    const frame = t => {
      raf = requestAnimationFrame(frame)
      const W = world.current, dt = last === null ? 0 : Math.min(0.05, (t - last) / 1000)
      last = t
      if (run.current) acc += dt * N / SECONDS
      while (acc >= 1) { prev = [W.lane.x[0], W.lane.v[0]]; W.step(); acc-- }
      fade += ((W.on ? 1 : 0) - fade) * Math.min(1, dt * 6)
      const q = prev || [W.lane.x[0], W.lane.v[0]], mix = (p, c) => p + (c - p) * acc
      const st = { k: W.lane.k - 1 + acc, x: mix(q[0], W.lane.x[0]), v: mix(q[1], W.lane.v[0]), fade }
      drawBall(ball.current, W, st); drawMap(map.current, W, st); drawPush(push.current, W, st)
      const s = [W.who(), W.repeats], key = s.join()
      if (key !== shown && (t - since > 700 || s[0] === NONE)) { shown = key; since = t; setStatus(s) }   // long enough to read
    }
    fetch(`${BASE}preset_default.json`).then(r => r.json()).then(p => { world.current = makeWorld(p); raf = requestAnimationFrame(frame) }).catch(e => setErr(e.message))
    const key = e => { if (e.key === ' ' && !e.target.closest('button, input, a')) { e.preventDefault(); run.current = !run.current } }
    window.addEventListener('keydown', key)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', key) }
  }, [])

  const toggle = () => { if (!world.current) return; run.current = true; world.current.setOn(!on); setOn(!on) }
  const shake = e => { const v = +e.target.value; setRough(v); world.current?.setNoise(QUIET + (ROUGH - QUIET) * v / 100) }

  if (err) return <main><p>The demo could not load: {err}</p></main>
  return (
    <main>
      <header>
        <div>
          <h1>Controlling chaos with tiny pushes</h1>
          <p className={`status s${status[0]}`} role="status">{say(...status)}</p>
        </div>
        <div className="inputs">
          <button role="switch" aria-checked={on} onClick={toggle}><span className="track"><i /></span>Control {on ? 'on' : 'off'}</button>
          <label>Disturbance<input type="range" min="0" max="100" value={rough} onChange={shake} aria-valuetext={`${rough}%`} /><span>low</span><span>high</span></label>
        </div>
      </header>
      <figure className="ball">
        <figcaption><b>The system.</b> A ball on ground that keeps rocking. It draws its path on the paper below.</figcaption>
        <canvas ref={ball} role="img" aria-label="A ball rolls between two valleys. Its position over time is drawn below, next to the target path." />
      </figure>
      <figure className="map">
        <figcaption><b>The controller.</b> {on ? 'For every position and speed, the arrow is the push it would give right now.' : 'Switched off, so it pushes nowhere.'}</figcaption>
        <canvas ref={map} role="img" aria-label="Map of the push at each position and speed, with the ball's state and the target path." />
      </figure>
      <figure className="push">
        <figcaption><b>The push it used.</b> Never more than 6% of the force rocking the ground.</figcaption>
        <canvas ref={push} role="img" aria-label="The push over time." />
      </figure>
      <footer>
        <ul>
          <li><i className="s0" />no control</li><li><i className="s1" />neural network (SAC)</li><li><i className="s2" />classical control (LQR)</li><li><i className="band" />target path</li>
        </ul>
        <a href={BASE}>Read the paper</a>
      </footer>
    </main>
  )
}
