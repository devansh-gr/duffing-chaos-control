// One run per click: the same start with the hybrid controller and without it, both from forcing phase 0 and without noise.
import { Lane, context, N, LOCK } from '../sim.js'

export { N }
export const NX = 640, NV = 480, XM = 2.4, VM = 1.8     // grid of backend/start_map.py
export const KEEP = 14 * N                              // steps of path kept
export const cell = (x, v) => [Math.min(NX - 1, Math.max(0, Math.floor((x + XM) / (2 * XM) * NX))), Math.min(NV - 1, Math.max(0, Math.floor((VM - v) / (2 * VM) * NV)))]
export const centre = (i, j) => [-XM + (i + 0.5) * 2 * XM / NX, VM - (j + 0.5) * 2 * VM / NV]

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
