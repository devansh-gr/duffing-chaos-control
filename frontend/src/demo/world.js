// One oscillator under the hybrid controller, with the history that the pictures draw.
import { Lane, context, mlp, N, REPEAT, LOCK } from '../sim.js'

export const SPAN = 7                                   // forcing periods of history kept on screen
export const NONE = 0, SAC = 1, LQR = 2                 // who is pushing
export const QUIET = 0.001, ROUGH = 0.02                // slider range; a little noise is always present, so the ball leaves the path when control stops

export function makeWorld(preset) {
  const ctx = context(preset), sac = mlp(ctx.sac)
  const lane = new Lane(ctx, 'none', [0.3], [0.1], QUIET, 8)
  const hist = []                                       // one record per step: position, target position, push, who
  let on = false, repeats = 0
  const who = () => !on ? NONE : lane.inside[0] ? LQR : SAC
  const step = () => {
    lane.step()
    repeats = lane.err[0] < LOCK ? repeats + 1 : 0
    hist.push([lane.x[0], ctx.orbit[lane.k % N][0], lane.u[0], who(), lane.v[0]])
    if (hist.length > SPAN * N + 1) hist.shift()
  }
  for (let i = 0; i < 40 * N; i++) step()
  return {
    ctx, lane, hist, step, who,
    get on() { return on },
    get repeats() { return on ? Math.floor(repeats / N) : 0 },
    setOn(v) { on = v; lane.ctrl = v ? 'hybrid' : 'none'; lane.inside[0] = 0; lane.usac[0] = 0; repeats = 0 },
    setNoise(s) { lane.sigma = s },
    // the control map: push at state (x, v) and who gives it, at step k. Same law as Lane.force without the exit margin.
    push(x, v, k) {
      const i = k % N, [xs, vs] = ctx.orbit[i], ex = x - xs, ev = v - vs, P = ctx.hyb.P[i], K = ctx.hyb.K[i]
      if (P[0] * ex * ex + 2 * P[1] * ex * ev + P[2] * ev * ev <= ctx.hyb.r ** 2) return [Math.max(-1, Math.min(1, -(K[0] * ex + K[1] * ev) / ctx.umax)), LQR]
      const ph = 2 * Math.PI * (i - i % REPEAT) / N
      return [sac([x, v, Math.sin(ph), Math.cos(ph), ex, ev]), SAC]
    },
  }
}
