"""What happens to the initial states that are not captured within 25 T (no noise).

The grid of paper_analysis.py ("basin") plus the 1,000 test states, run for 100 T instead of 25 T, at both force limits.
States still not captured at 100 T are continued to 500 T.

    .venv/bin/python uncaptured.py          # about 3 min; writes exported_artifacts/uncaptured.json
"""
import json
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import torch

from benchmark import ART, COUNT, HOLD, IC_SEED, hybrid_tables, sac_policy
from chronos.control import periodic_lqr
from chronos.torch_env import CAPTURE_TOL, REPEAT, Duffing, attractor_states

HORIZONS, LONG, NX, NV, X, W = (25, 40, 60, 80, 100), 500, 170, 115, (-1.7, 1.7), (-1.1, 1.2)
phys = json.loads((ART / "physics_default.json").read_text())
bench = json.loads((ART / "benchmark_summary.json").read_text())
p, n = phys["params"], phys["steps_per_period"]
prm = (p["d"], p["a"], p["b"], p["g"], p["w"])
orbit = np.array(next(o for o in phys["orbits"] if o["id"] == "P1-C")["samples"])
SAC = {0.03: "sac_policy_p1_umax0.03_clean.json", 0.15: "sac_policy_p1.json"}


def run(x, v, kind, umax, horizons):
    """Captured flags at each horizon (paper rule), hand-off entries and time in the region up to the first horizon, final state."""
    hyb = bench["hybrid"][str(umax)]
    P = torch.as_tensor(hybrid_tables(orbit, n, prm, hyb["R"])[1])
    R = hyb["R"] if kind == "hybrid" else next(r for r in bench["results"] if r["u_max"] == umax and r["sigma"] == 0)["controllers"]["LQR"]["R"]
    K = torch.as_tensor(periodic_lqr(orbit, n, prm, q=(1.0, 1.0), r=R, tol=1e-8, max_sweeps=2000)[0])
    pol, env = sac_policy(ART / SAC[umax]), Duffing(prm, orbit, n, umax, dtype=torch.float64)
    env.reset(x, v)
    m = len(x)
    bad, entries, inside, caps = torch.zeros(m, dtype=torch.long), torch.zeros(m, dtype=torch.long), torch.zeros(m, dtype=torch.bool), {}
    for k in range(horizons[-1] * n):
        e, Pk = env.error(), P[k % n]
        lev = Pk[0, 0] * e[:, 0] ** 2 + 2 * Pk[0, 1] * e[:, 0] * e[:, 1] + Pk[1, 1] * e[:, 1] ** 2
        now = torch.where(inside, lev <= hyb["r_exit"] ** 2, lev <= hyb["r"] ** 2)
        if k < horizons[0] * n:
            entries += now & ~inside
        inside = now
        if kind != "lqr" and k % REPEAT == 0:
            us = umax * pol(env.obs())
        ul = (-(e * K[k % n]).sum(-1)).clamp(-umax, umax)
        env.step(ul if kind == "lqr" else us if kind == "sac" else torch.where(inside, ul, us))
        bad[env.error().norm(dim=-1) >= CAPTURE_TOL] = env.k
        if env.k % n == 0 and env.k // n in horizons:
            caps[env.k // n] = env.k - bad >= HOLD * n
    return caps, entries, env.x, env.v


def job(a):
    kind, umax = a
    torch.set_num_threads(2)
    gx, gv = (np.array(b[0]) + (np.arange(q) + 0.5) * (b[1] - b[0]) / q for b, q in ((X, NX), (W, NV)))
    ics = np.concatenate([np.array([(s, t) for t in gv for s in gx]), attractor_states(prm, COUNT, n, seed=IC_SEED)])
    caps, entries, x, v = run(ics[:, 0], ics[:, 1], kind, umax, HORIZONS)
    out, G = {"controller": kind, "u_max": umax}, NX * NV
    for name, s in (("grid", slice(0, G)), ("test", slice(G, None))):
        miss, ent = ~caps[25][s], entries[s]
        out[name] = {"states": len(miss), "captured": {str(h): int(c[s].sum()) for h, c in caps.items()}, "missed_25": int(miss.sum()),
                     "missed_25_later_captured_100": int((miss & caps[100][s]).sum()), "captured_25_lost_100": int((~miss & ~caps[100][s]).sum()),
                     "missed_25_never_entered": int((miss & (ent == 0)).sum()), "missed_25_entered_once": int((miss & (ent == 1)).sum()), "missed_25_entered_more": int((miss & (ent > 1)).sum())}
    left = (~caps[100]).nonzero()[:, 0]
    if len(left):
        c2, _, x2, v2 = run(x[left], v[left], kind, umax, (100, 200, LONG - 100))
        g = left < G
        out["left_at_100"] = {"grid": int(g.sum()), "test": int((~g).sum()), **{f"grid_captured_{h + 100}": int(c[g].sum()) for h, c in c2.items()}, **{f"test_captured_{h + 100}": int(c[~g].sum()) for h, c in c2.items()}}
        r = ~c2[LONG - 100]
        out["left_at_500"] = {"count": int(r.sum()), "phase0_states": [[round(float(a), 4), round(float(b), 4)] for a, b in zip(x2[r][:12], v2[r][:12])]}
    return out


if __name__ == "__main__":
    with ProcessPoolExecutor(6) as ex:
        res = list(ex.map(job, [(k, u) for u in (0.03, 0.15) for k in ("lqr", "sac", "hybrid")]))
    (ART / "uncaptured.json").write_text(json.dumps(res, indent=1))
    for r in res:
        print(json.dumps(r))
