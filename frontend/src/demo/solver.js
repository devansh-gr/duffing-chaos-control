// Keeps the picture sharp while the camera moves: a coarse map of the newest window first, then finer ones once the camera rests.
export function makeSolver(preset, table, onTile) {
  if (typeof OffscreenCanvas === 'undefined') return Promise.resolve(null)
  const w = new Worker(new URL('./solver.worker.js', import.meta.url), { type: 'module' })
  let id = 0, want = null, now = null, step = 0         // step: cell size in pixels of the running job, 0 when idle
  const run = s => { step = s; w.postMessage({ id: ++id, win: now.win, W: Math.round(now.w / s), H: Math.round(now.h / s) }) }
  const next = () => { now = want; want = null; run(4) }
  const show = (win, wide, high) => { want = { win, w: wide, h: high }; if (step !== 4) next() }
  return new Promise(ok => {
    w.onerror = () => ok(null)
    w.onmessage = ({ data }) => {
      if ('ready' in data) return ok(data.ready ? { show, end: () => w.terminate() } : null)
      if (data.id !== id) return
      onTile(data.tile)
      if (want) next(); else if (step > 0.5) run(step / 2); else step = 0
    }
    w.postMessage({ preset, table })
  })
}
