"""Further measurements reported in paper/chronos_note.pdf, on the trained policies and settings of benchmark.py.

    .venv/bin/python paper_analysis.py          # about two minutes; writes exported_artifacts/paper_analysis.json

  strip     errors that a force within the limit can return to the orbit, in the linearised model
  paired    per-state outcomes of the main results table, reproduced exactly, and the exact McNemar test
  target    first entry into the hand-off region from the test states
  hold      the capture criterion for states started inside the hand-off region
  effort    effort split into before and after hand-off, and over the last 5 T of captured runs
  sweep     capture against noise intensity at fixed settings
  basin     settling time over a grid of initial states without noise
  example   the first test state captured by the hybrid but by neither component, with the same noise
"""
import json
import math
import time

import numpy as np
import torch

import benchmark
from benchmark import ART, COUNT, HOLD, IC_SEED, PERIODS, hybrid_tables, sac_policy
from chronos.control import periodic_lqr, wilson
from chronos.kernels import rk4
from chronos.torch_env import CAPTURE_TOL, REPEAT, Duffing, attractor_states

UMAX, SIGMAS, SEED = 0.03, (0.0, 0.01, 0.02), 7
phys = json.loads((ART / "physics_default.json").read_text())
bench = json.loads((ART / "benchmark_summary.json").read_text())
p, n = phys["params"], phys["steps_per_period"]
prm = (p["d"], p["a"], p["b"], p["g"], p["w"])
orbs = {o["id"]: np.array(o["samples"]) for o in phys["orbits"]}
orbit, hyb = orbs["P1-C"], bench["hybrid"]["0.03"]
PATHS = {"SAC_CLEAN": ART / "sac_policy_p1_umax0.03_clean.json", "SAC_ROBUST": ART / "sac_policy_p1_umax0.03_robust.json"}
POL = {k: sac_policy(v) for k, v in PATHS.items()}
GAIN, MULT = {}, {}
for R in (0.1, 1.0, 10.0):
    K, mu, _ = periodic_lqr(orbit, n, prm, q=(1.0, 1.0), r=R, tol=1e-8, max_sweeps=2000)
    GAIN[R], MULT[R] = torch.as_tensor(K), sorted((abs(complex(m)) for m in mu), reverse=True)
P = torch.as_tensor(hybrid_tables(orbit, n, prm, hyb["R"])[1])
ICS = attractor_states(prm, COUNT, n, seed=IC_SEED)


def run(ics, ctrl, sigma, R=None, periods=PERIODS, trace=None):
    """ctrl: none, lqr (weight R), SAC_CLEAN, SAC_ROBUST or hybrid. Fresh noise stream, as in benchmark.curves."""
    env = Duffing(prm, orbit, n, UMAX, sigma=sigma, dtype=torch.float64, seed=SEED)
    env.reset(ics[:, 0], ics[:, 1])
    m = len(ics)
    last_bad, entry = torch.zeros(m, dtype=torch.long), torch.full((m,), -1, dtype=torch.long)
    inside, handoffs = torch.zeros(m, dtype=torch.bool), torch.zeros(m, dtype=torch.long)
    J = torch.zeros(3, m, dtype=torch.float64)  # outside, inside, last 5 T
    t_in, tail = torch.zeros(m, dtype=torch.float64), torch.zeros(m, dtype=torch.float64)
    u, us, rec = torch.zeros(m, dtype=torch.float64), None, []
    for k in range(periods * n):
        e, Pk = env.error(), P[k % n]
        lev = Pk[0, 0] * e[:, 0] ** 2 + 2 * Pk[0, 1] * e[:, 0] * e[:, 1] + Pk[1, 1] * e[:, 1] ** 2
        entry[(entry < 0) & (lev <= hyb["r"] ** 2)] = k
        if ctrl in POL or ctrl == "hybrid":
            if k % REPEAT == 0:
                us = UMAX * POL["SAC_CLEAN" if ctrl == "hybrid" else ctrl](env.obs())
            u = us
        if ctrl in ("lqr", "hybrid"):
            ul = (-(e * GAIN[hyb["R"] if ctrl == "hybrid" else R][k % n]).sum(-1)).clamp(-UMAX, UMAX)
            if ctrl == "hybrid":
                now = torch.where(inside, lev <= hyb["r_exit"] ** 2, lev <= hyb["r"] ** 2)
                handoffs += now & ~inside
                inside = now
                u = torch.where(inside, ul, us)
            else:
                u = ul
        if trace is not None and k % REPEAT == 0:
            rec.append((k / n, float(e[trace].norm()), float(u[trace]), bool(inside[trace])))
        env.step(u)
        w = u ** 2 * env.h
        J[0] += w * ~inside
        J[1] += w * inside
        t_in += inside
        en = env.error().norm(dim=-1)
        if k >= (periods - HOLD) * n:
            J[2] += w
            tail += en
        last_bad[en >= CAPTURE_TOL] = env.k
    settle = last_bad.double() / n
    return {"settle": settle, "cap": settle <= periods - HOLD, "entry": torch.where(entry < 0, math.inf, entry.double() / n),
            "J": J, "t_in": t_in / (periods * n), "handoffs": handoffs, "tail": tail / (HOLD * n), "trace": rec}


def rate(c):
    k, m = int(c.sum()), len(c)
    return {"rate": k / m, "ci95": wilson(k, m)}


def mcnemar(a, b):
    """Two-sided exact McNemar test on paired outcomes; returns the discordant counts and p."""
    x, y = int((a & ~b).sum()), int((~a & b).sum())
    t = sum(math.comb(x + y, i) for i in range(min(x, y) + 1))
    d, m = (x - y) / len(a), len(a)
    se = math.sqrt((x + y) - (x - y) ** 2 / m) / m
    return {"only_first": x, "only_second": y, "p": min(1.0, 2 * t / 2 ** (x + y)), "diff": d, "ci95": (d - 1.96 * se, d + 1.96 * se)}


def recoverable():
    """With w the left eigenvector of the monodromy matrix for the unstable multiplier mu, carried along the orbit as
    w_{k+1}' A_k = w_k', the product w_k' e_k changes only through the control. It must reach zero, so
    |w_0' e_0| <= u_max * sum_k |w_{k+1}' B_k| / (1 - 1/|mu|), with the sum over one period. Returns w_0 and this bound."""
    h, d = phys["T"] / n, 1e-6
    f = lambda k, x, v, u: np.array(rk4(k * h, x, v, u, h, *prm))
    A = [np.column_stack([(f(k, x + a, v + b, 0.0) - f(k, x - a, v - b, 0.0)) / (2 * d) for a, b in ((d, 0.0), (0.0, d))]) for k, (x, v) in enumerate(orbit)]
    B = [(f(k, x, v, d) - f(k, x, v, -d)) / (2 * d) for k, (x, v) in enumerate(orbit)]
    M = np.eye(2)
    for a in A:
        M = a @ M
    mu, W = np.linalg.eig(M.T)
    i = abs(mu).argmax()
    w0 = w = W[:, i].real / np.linalg.norm(W[:, i].real)
    total = 0.0
    for a, b in zip(A, B):
        w = np.linalg.solve(a.T, w)
        total += abs(w @ b)
    return w0, UMAX * total / (1 - 1 / abs(mu[i]))


class Recorder(Duffing):
    """Records which states each rollout captured, so that benchmark.compare can be replayed unchanged."""
    masks = []

    def reset(self, x0, v0):
        super().reset(x0, v0)
        self.bad = torch.zeros(len(x0), dtype=torch.long)
        Recorder.masks.append(self.bad)

    def step(self, u):
        super().step(u)
        self.bad[self.error().norm(dim=-1) >= CAPTURE_TOL] = self.k


t0, out = time.time(), {"lqr_multipliers": {str(R): m for R, m in MULT.items()}}

benchmark.Duffing = Recorder
out["paired"] = {}
for s in SIGMAS:
    Recorder.masks = []
    rows = benchmark.compare(prm, n, orbit, torch.tensor(orbs["P1-B"]), UMAX, s, SEED, PATHS, ICS, hybrid=hyb)
    old = next(r for r in bench["results"] if (r["u_max"], r["sigma"]) == (UMAX, s))["controllers"]
    caps = [b / n <= PERIODS - HOLD for b in Recorder.masks]  # none, 6 gains, 3 weights, 2 policies, hybrid
    pick = {"PYRAGAS": caps[1 + list(rows["PYRAGAS"]["tuning"]).index(f"K={rows['PYRAGAS']['gain']}")],
            "LQR": caps[7 + [0.1, 1.0, 10.0].index(rows["LQR"]["R"])], "SAC_CLEAN": caps[10], "SAC_ROBUST": caps[11], "HYBRID": caps[12]}
    for c, mask in pick.items():
        assert int(mask.sum()) == rows[c]["captured"] == old[c]["captured"], (s, c)
    out["paired"][str(s)] = {c: mcnemar(pick["HYBRID"], pick[c]) for c in pick if c != "HYBRID"}
print(f"table reproduced exactly, {time.time() - t0:.0f} s")
for s, r in out["paired"].items():
    print(s, {c: (v["only_first"], v["only_second"], f"{v['p']:.2g}", f"{100 * v['diff']:.1f}", [round(100 * q, 1) for q in v["ci95"]]) for c, v in r.items()})

# targeting: first entry into the hand-off region; holding: started inside it
rng = np.random.default_rng(1)
lam, V = np.linalg.eigh(P[0].numpy())
rad, th = hyb["r"] * np.sqrt(rng.random(COUNT)), rng.uniform(0, 2 * np.pi, COUNT)
near = orbit[0] + (np.stack((rad * np.cos(th), rad * np.sin(th))) / np.sqrt(lam)[:, None]).T @ V.T
w0, reach = recoverable()
ok = torch.as_tensor(abs((near - orbit[0]) @ w0) <= reach)
out["strip"] = {"w": w0.tolist(), "reach": reach, "half_width": hyb["r"] * math.sqrt(w0 @ np.linalg.inv(P[0].numpy()) @ w0), "fraction": float(ok.double().mean())}
print("strip", out["strip"])
KINDS = {"NONE": ("none", None), "LQR10": ("lqr", 10.0), "LQR01": ("lqr", 0.1), "SAC_CLEAN": ("SAC_CLEAN", None),
         "SAC_ROBUST": ("SAC_ROBUST", None), "HYBRID": ("hybrid", None)}
out["target"], out["hold"], out["effort"] = {}, {}, {}
for s in SIGMAS:
    far = {c: run(ICS, k, s, R) for c, (k, R) in KINDS.items()}
    mid = bench["curves_40T"]["by_sigma"][str(s)]
    for c in ("SAC_CLEAN", "SAC_ROBUST", "HYBRID"):
        assert abs(float(far[c]["cap"].double().mean()) - mid[c]["locked"][PERIODS - 1]) < 1e-9, (s, c)
    q = lambda e, a: (lambda v: None if math.isinf(v) else v)(float(e.sort().values[int(a * COUNT) - 1]))
    out["target"][str(s)] = {c: {"median": q(r["entry"], 0.5), "p90": q(r["entry"], 0.9), "by5": float((r["entry"] <= 5).double().mean()),
                                 "by25": float((r["entry"] <= 25).double().mean()),
                                 "cdf": [float((r["entry"] <= j / 2).double().mean()) for j in range(51)]} for c, r in far.items()}
    out["effort"][str(s)] = {c: {"tail": float(r["J"][2][r["cap"]].mean() / HOLD) if r["cap"].any() else None, "captured": int(r["cap"].sum()),
                                 "outside": float(r["J"][0].mean()), "inside": float(r["J"][1].mean()), "t_in": float(r["t_in"].mean()),
                                 "handoffs_median": float(r["handoffs"].double().median()), "handoffs_mean": float(r["handoffs"].double().mean())} for c, r in far.items()}
    held = {c: run(near, k, s, R) for c, (k, R) in KINDS.items()}
    out["hold"][str(s)] = {c: {**rate(r["cap"]), "error": float(r["tail"].median()), "in_strip": rate(r["cap"][ok]), "off_strip": rate(r["cap"][~ok])} for c, r in held.items()}
    print(f"\nsigma {s}")
    for c in KINDS:
        a, b, d = out["target"][str(s)][c], out["hold"][str(s)][c], out["effort"][str(s)][c]
        print(f"  {c:10s} entry median {a['median']} p90 {a['p90']} by5 {a['by5']:.3f} by25 {a['by25']:.3f} | hold {b['rate']:.3f} err {b['error']:.2g} | "
              f"tail/T {d['tail']} n {d['captured']} out {d['outside']:.4f} in {d['inside']:.4f} t_in {d['t_in']:.3f} handoffs {d['handoffs_median']} {d['handoffs_mean']:.2f}")

out["sweep"] = {"sigma": [round(0.0025 * i, 4) for i in range(13)], "capture": {}}
for c, (k, R) in {**KINDS, "LQR1": ("lqr", 1.0)}.items():
    if c != "NONE":
        out["sweep"]["capture"][c] = [rate(run(ICS, k, s, R)["cap"]) for s in out["sweep"]["sigma"]]
        print(c, [round(100 * r["rate"], 1) for r in out["sweep"]["capture"][c]])

NX, NV, X, W = 170, 115, (-1.7, 1.7), (-1.1, 1.2)
gx, gv = (np.array(a[0]) + (np.arange(m) + 0.5) * (a[1] - a[0]) / m for a, m in ((X, NX), (W, NV)))
grid = np.array([(a, b) for b in gv for a in gx])
out["basin"] = {"nx": NX, "nv": NV, "x": X, "v": W}
for c in ("LQR10", "SAC_CLEAN", "HYBRID"):
    r = run(grid, KINDS[c][0], 0.0, KINDS[c][1])
    out["basin"][c] = {"rate": float(r["cap"].double().mean()), "settle": [round(float(t), 2) if ok else None for t, ok in zip(r["settle"], r["cap"])]}
    print("basin", c, out["basin"][c]["rate"])

caps = {c: run(ICS, KINDS[c][0], 0.01, KINDS[c][1])["cap"] for c in ("LQR10", "SAC_CLEAN", "HYBRID")}
only = caps["HYBRID"] & ~caps["LQR10"] & ~caps["SAC_CLEAN"]
i = int(only.nonzero()[0])
out["example"] = {"index": i, "x0": ICS[i].tolist(), "sigma": 0.01, "count": int(only.sum()), "runs": {}}
for c in ("LQR10", "SAC_CLEAN", "HYBRID"):
    r = run(ICS, KINDS[c][0], 0.01, KINDS[c][1], trace=i)
    out["example"]["runs"][c] = {"captured": bool(r["cap"][i]), "settle": float(r["settle"][i]), "trace": r["trace"]}
    print("example", i, ICS[i], c, bool(r["cap"][i]), float(r["settle"][i]))
(ART / "paper_analysis.json").write_text(json.dumps(out))
print(f"wrote paper_analysis.json in {time.time() - t0:.0f} s; LQR multipliers {MULT}")
