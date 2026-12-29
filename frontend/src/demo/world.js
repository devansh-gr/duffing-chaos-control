// One run per click: the same start with the hybrid controller and without it, both from forcing phase 0 and without noise.
import { Lane, context, N, HOLD } from '../sim.js'

export { N }
export const XM = 2.4, VM = 1.8                         // half ranges of backend/start_map.py
export const KEEP = 14 * N                              // steps of path kept
// a tile is a rectangle of the map: its bounds, its size in cells, and the settling time of every cell in tenths of a period
export const inside = (t, x, v) => x >= t.x0 && x < t.x1 && v > t.v0 && v <= t.v1
export function look(t, x, v) {                         // the cell under a point, and the exact state it was computed for
  const i = Math.min(t.W - 1, Math.floor((x - t.x0) / (t.x1 - t.x0) * t.W)), j = Math.min(t.H - 1, Math.floor((t.v1 - v) / (t.v1 - t.v0) * t.H))
  const q = [t.x0 + (i + 0.5) * (t.x1 - t.x0) / t.W, t.v1 - (j + 0.5) * (t.v1 - t.v0) / t.H]
  return { s: t.s[j * t.W + i], q: t.single ? q.map(Math.fround) : q }
}

// settling time of one state in periods, or null, in double precision like the run that a click plays (about 3 ms)
export function settling(preset, x, v) {
  const l = new Lane(context(preset), 'hybrid', [x], [v])
  let last = 0
  for (let k = 1; k <= 25 * N; k++) { l.step(); if (l.streak[0] === 0) last = k }
  return 25 * N - last >= HOLD ? last / N : null
}

export function makeRun(preset, x, v) {
  const ctx = context(preset), arm = c => ({ lane: new Lane(ctx, c, [x], [v]), path: [[x, v]] })
  const run = { on: arm('hybrid'), off: arm('none'), k: 0, caught: null }
  run.step = () => {
    for (const a of [run.on, run.off]) {
      a.lane.step(); a.path.push([a.lane.x[0], a.lane.v[0]])
      if (a.path.length > KEEP) a.path.shift()
    }
    run.k++
    const s = run.on.lane.streak[0]
    if (s === 0) run.caught = null
    else if (s >= N && run.caught === null) run.caught = (run.k - s) / N     // on the path for one full period
  }
  return run
}
