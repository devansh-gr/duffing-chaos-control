"""Builds every figure data file, results table and quoted number in chronos_note.tex from
backend/exported_artifacts/*.json. The phase-plane figure also calls the engine to recompute the attractor
section and the Riccati ellipsoid from the exported parameters and orbit samples.

    cd paper && ../backend/.venv/bin/python make_figs.py && tectonic chronos_note.tex
    ../backend/.venv/bin/python make_figs.py --png      # also the phase-plane and capture figures as 300 DPI images in launch/

It also writes the numbers shown on the web page to frontend/src/results.json.
"""
import json
import math
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
BACK = HERE.parent / "backend"
sys.path.insert(0, str(BACK))
from benchmark import hybrid_tables  # noqa: E402
from chronos.kernels import section  # noqa: E402

ART, GEN = BACK / "exported_artifacts", HERE / "gen"
GEN.mkdir(exist_ok=True)
phys = json.loads((ART / "physics_default.json").read_text())
bench = json.loads((ART / "benchmark_summary.json").read_text())
extra = json.loads((ART / "paper_analysis.json").read_text())
CTRL = [("NONE", "No control"), ("PYRAGAS", "Pyragas"), ("LQR", "Periodic LQR"), ("SAC_CLEAN", "SAC (clean)"),
        ("SAC_ROBUST", "SAC (robust)"), ("HYBRID", "Hybrid")]
SHORT = {"PYRAGAS": "Pyr", "LQR": "Lqr", "SAC_CLEAN": "Sac", "SAC_ROBUST": "Rob", "HYBRID": "Hyb"}
SIG = {0.0: "Zero", 0.01: "One", 0.02: "Two"}
rows = {(r["u_max"], r["sigma"]): r["controllers"] for r in bench["results"]}
orb = {o["id"]: o for o in phys["orbits"]}
pct = lambda v: f"{100 * v:.1f}"


def sci(v, digits=1):
    m, e = f"{v:.{digits}e}".split("e")
    return rf"{m}\times 10^{{{int(e)}}}"


def write(name, text):
    (GEN / name).write_text(text)


# quoted numbers
M = {}
for s, sn in SIG.items():
    for c, cn in SHORT.items():
        M[f"cap{cn}{sn}"] = pct(rows[0.03, s][c]["capture"])
        M[f"eff{cn}{sn}"] = f"{rows[0.03, s][c]['mean_effort']:.3f}"
        if c != "PYRAGAS":
            M[f"late{cn}{sn}"] = pct(bench["curves_40T"]["by_sigma"][str(s)][c]["locked"][-1])
            M[f"mid{cn}{sn}"] = pct(bench["curves_40T"]["by_sigma"][str(s)][c]["locked"][24])
    M[f"gapLqr{sn}"] = f"{100 * (rows[0.03, s]['HYBRID']['capture'] - rows[0.03, s]['LQR']['capture']):.1f}"
z = rows[0.03, 0.0]
M["gapSacZero"] = f"{100 * (z['HYBRID']['capture'] - z['SAC_CLEAN']['capture']):.1f}"
M["capSacBigMin"] = pct(min(rows[0.15, s]["SAC_CLEAN"]["capture"] for s in SIG))
M["ratioSac"] = f"{z['SAC_CLEAN']['mean_effort'] / z['HYBRID']['mean_effort']:.1f}"
M["ratioLqr"] = f"{z['LQR']['mean_effort'] / z['HYBRID']['mean_effort']:.1f}"
M["lqrSmallR"] = pct(z["LQR"]["tuning"]["R=0.1"])
M["lqrSmallOne"] = pct(rows[0.03, 0.01]["LQR"]["tuning"]["R=0.1"])
assert [rows[0.03, s]["LQR"]["R"] for s in SIG] == [10.0, 10.0, 0.1]  # stated in the text
M["effMax"] = f"{0.03 ** 2 * bench['horizon_T'] * phys['T']:.3f}"
M["partner"] = str(rows[0.15, 0.0]["PYRAGAS"]["captured_on_partner"])
M["capPyrBig"] = pct(rows[0.15, 0.0]["PYRAGAS"]["capture"])
L = phys["lyapunov"]["gamma_0.50"]
M["lyap"], M["lyapSe"] = f"{L['mean']:.4f}", f"{L['se']:.4f}"
M["rkErr"], M["rkOrder"] = sci(phys["integrator"]["one_period_error"]), f"{phys['integrator']['observed_order']:.2f}"
C, B, A = orb["P1-C"], orb["P1-B"], orb["P1-A"]
M["orbX"], M["orbV"] = (f"{q:.6f}" for q in C["s"])
M["muOne"], M["muTwo"] = (f"{q:.4f}" for q in C["mu"])
M["muA"] = f"{A['mu'][0]:.2f}"
M["maxRes"] = sci(max(o["residual"] for o in phys["orbits"]))
M["maxResDop"] = sci(max(o["residual_dop853"] for o in phys["orbits"]))
M["maxDet"] = sci(max(abs(o["det_M"] / o["det_expected"] - 1) for o in phys["orbits"]))
assert len(phys["orbits"]) == 7  # "Seven" is spelled out in the text
M["period"] = f"{phys['T']:.4f}"
H = bench["hybrid"]["0.03"]
tie = [round(1000 * sum(H["validation"][f"R=0.1,r={r}"]["captures"])) for r in (0.2, 0.25)]
assert tie[0] == tie[1]  # exact tie, broken by grid order in tune_hybrid
M["tieCount"] = str(tie[0])
M["hybR"], M["hybr"], M["hybrx"] = str(H["R"]), str(H["r"]), str(H["r_exit"])

# further measurements (backend/paper_analysis.py)
XC = {"NONE": "Non", "LQR10": "LqrB", "LQR01": "LqrS", "SAC_CLEAN": "Sac", "SAC_ROBUST": "Rob", "HYBRID": "Hyb"}
XL = {"NONE": "No control", "LQR10": "LQR, $R=10$", "LQR01": "LQR, $R=0.1$", "SAC_CLEAN": "SAC (clean)", "SAC_ROBUST": "SAC (robust)", "HYBRID": "Hybrid"}
per_period = 0.03 ** 2 * phys["T"]  # effort of one saturated period
for s, sn in SIG.items():
    k = str(s)
    for c, cn in XC.items():
        t, d, e = extra["target"][k][c], extra["hold"][k][c], extra["effort"][k][c]
        M[f"entry{cn}{sn}"], M[f"reach{cn}{sn}"], M[f"hold{cn}{sn}"] = f"{t['median']:.1f}", pct(t["by25"]), pct(d["rate"])
        M[f"in{cn}{sn}"], M[f"off{cn}{sn}"] = pct(d["in_strip"]["rate"]), pct(d["off_strip"]["rate"])
        if e["tail"]:
            M[f"tail{cn}{sn}"] = f"{e['tail']:.4f}" if e["tail"] >= 1e-3 else sci(e["tail"])
    e = extra["effort"][k]["HYBRID"]
    M[f"active{sn}"], M[f"handoffs{sn}"], M[f"outside{sn}"] = f"{100 * e['t_in']:.0f}", f"{e['handoffs_mean']:.2f}", f"{100 * e['outside'] / (e['outside'] + e['inside']):.0f}"
M["tailMax"], M["tailShare"] = f"{per_period:.4f}", f"{100 * extra['effort']['0.0']['SAC_CLEAN']['tail'] / per_period:.0f}"
q = extra["paired"]["0.0"]["SAC_CLEAN"]
M["onlyHyb"], M["onlySac"], M["pairP"], M["pairLo"], M["pairHi"] = str(q["only_first"]), str(q["only_second"]), f"{q['p']:.3f}", f"{100 * q['ci95'][0]:.1f}", f"{100 * q['ci95'][1]:.1f}"
others = [v["p"] for r in extra["paired"].values() for v in r.values() if v is not q]
assert len(others) == 11 and max(others) < 1e-6 and 12 * q["p"] > 0.05  # stated in the text
Z = extra["strip"]
M["stripReach"], M["stripHalf"], M["stripShare"] = f"{Z['reach']:.3f}", f"{Z['half_width']:.3f}", f"{100 * Z['fraction']:.0f}"
M["stripRatio"], M["wOne"], M["wTwo"] = f"{Z['half_width'] / Z['reach']:.1f}", f"{abs(Z['w'][0]):.3f}", f"{abs(Z['w'][1]):.3f}"
assert (bench["hybrid"]["0.15"]["R"], bench["hybrid"]["0.15"]["r"]) == (0.1, 0.1)  # stated in the text
M["stripReachBig"], M["stripHalfBig"] = f"{5 * Z['reach']:.3f}", f"{Z['half_width'] * 0.1 / bench['hybrid']['0.03']['r']:.3f}"
for R, name in (("0.1", "multS"), ("10.0", "multB")):
    M[name] = sci(extra["lqr_multipliers"][R][0]) if R == "0.1" else f"{extra['lqr_multipliers'][R][0]:.3f}"
for c, cn in (("LQR10", "Lqr"), ("SAC_CLEAN", "Sac"), ("HYBRID", "Hyb")):
    M[f"grid{cn}"] = pct(extra["basin"][c]["rate"])
# longer runs of the grid states that are grey in the settling-time maps
late = {(q["controller"], q["u_max"]): q for q in json.loads((ART / "uncaptured.json").read_text())}
for c, cn in (("lqr", "Lqr"), ("sac", "Sac"), ("hybrid", "Hyb")):
    q = late[c, 0.03]["grid"]
    assert q["captured_25_lost_100"] == 0 and late[c, 0.15]["grid"]["missed_25"] == 0  # stated in the text
    assert round(1000 * q["captured"]["25"] / q["states"]) == round(1000 * extra["basin"][{"lqr": "LQR10", "sac": "SAC_CLEAN", "hybrid": "HYBRID"}[c]]["rate"])
write("table_late.tex", " \\\\\n".join(" & ".join([nm, *(str(late[c, 0.03]["grid"]["states"] - late[c, 0.03]["grid"]["captured"][h]) for h in ("25", "40", "60", "80", "100"))])
                                      for c, nm in (("lqr", "LQR, $R=10$"), ("sac", "SAC (clean)"), ("hybrid", "Hybrid"))) + " \\\\")
q = late["hybrid", 0.03]["grid"]
M["missHyb"], M["missNever"], M["missOnce"], M["missMore"] = (str(q[k]) for k in ("missed_25", "missed_25_never_entered", "missed_25_entered_once", "missed_25_entered_more"))
q = late["lqr", 0.03]["left_at_100"]
M["lateLqrLeft"] = str(q["grid"])
assert q["grid_captured_300"] == q["grid"] and q["test_captured_300"] == q["test"]  # stated in the text
assert extra["basin"]["nx"] * extra["basin"]["nv"] == late["lqr", 0.03]["grid"]["states"] == 19550
assert [extra["example"]["runs"][c]["captured"] for c in ("LQR10", "SAC_CLEAN", "HYBRID")] == [False, False, True]
M["exCount"] = str(extra["example"]["count"])
M["exX"], M["exV"] = (f"{v:.3f}" for v in extra["example"]["x0"])
sw = {c: [100 * r["rate"] for r in v] for c, v in extra["sweep"]["capture"].items()}
sigs = extra["sweep"]["sigma"]
M["sweepSacHalf"], M["sweepHybHalf"] = f"{sw['SAC_CLEAN'][sigs.index(0.005)]:.1f}", f"{sw['HYBRID'][sigs.index(0.005)]:.1f}"
M["sweepHybLate"] = f"{sw['HYBRID'][sigs.index(0.015)]:.1f}"
best_lqr = [max(sw[c][i] for c in ("LQR01", "LQR1", "LQR10")) for i in range(len(sigs))]
M["sweepLqrLate"] = f"{best_lqr[sigs.index(0.015)]:.1f}"
assert all(h >= b for h, b in zip(sw["HYBRID"], best_lqr))  # "at every intensity tested"
write("sweep.dat", "s Hyb HybLo HybHi Sac Rob Lqr\n" + "\n".join(
    f"{s:g} {sw['HYBRID'][i]:.1f} {100 * extra['sweep']['capture']['HYBRID'][i]['ci95'][0]:.2f} {100 * extra['sweep']['capture']['HYBRID'][i]['ci95'][1]:.2f} "
    f"{sw['SAC_CLEAN'][i]:.1f} {sw['SAC_ROBUST'][i]:.1f} {best_lqr[i]:.1f}" for i, s in enumerate(sigs)))
write("entry.dat", "T " + " ".join(XC.values()) + "\n" + "\n".join(
    f"{j / 2:g} " + " ".join(f"{100 * extra['target']['0.0'][c]['cdf'][j]:.1f}" for c in XC) for j in range(51)))
for c, cn in (("LQR10", "Lqr"), ("SAC_CLEAN", "Sac"), ("HYBRID", "Hyb")):
    write(f"example_{cn}.dat", "T e u\n" + "\n".join(f"{t:.5f} {e:.5g} {u:.5f}" for t, e, u, _ in extra["example"]["runs"][c]["trace"]))
logs = {t: json.loads((ART / f"sac_policy_p1_umax0.03_{t}.json").read_text())["training"]["log"] for t in ("clean", "robust")}
write("training.dat", "ep clean robust noisy\n" + "\n".join(
    f"{a['episode']} {100 * a['capture']:.1f} {100 * b['capture']:.1f} {100 * b['capture_sigma_0.01']:.1f}" for a, b in zip(logs["clean"], logs["robust"])))
M["ckBest"] = str(max(logs["clean"], key=lambda r: (r["capture"], -(r["median_settle_T"] or 99)))["episode"])
late = [100 * r["capture"] for r in logs["clean"] if r["episode"] > 100]
M["ckLo"], M["ckHi"], M["ckLast"] = f"{min(late):.1f}", f"{max(late):.1f}", f"{late[-1]:.1f}"

write("table_orbits.tex", "\n".join(
    rf"{o['id']} & {o['period']} & ${o['s'][0]:.4f}$ & ${o['s'][1]:.4f}$ & ${o['mu'][0]:.3f}$ & ${o['mu'][1]:.4f}$ & {'yes' if o['pyragas_admissible'] else 'no'} \\" for o in phys["orbits"]))
PL = {"PYRAGAS": "Pyragas", "LQR": "Periodic LQR", "SAC_CLEAN": "SAC (clean)", "SAC_ROBUST": "SAC (robust)"}
write("table_paired.tex", "\n".join(PL[c] + "".join(
    f" & {100 * v['diff']:.1f} [{100 * v['ci95'][0]:.1f}, {100 * v['ci95'][1]:.1f}]" for v in (extra["paired"][str(s)][c] for s in SIG)) + r" \\" for c in PL))
write("table_split.tex", "\n".join(
    f"{XL[c]} & {extra['target']['0.0'][c]['median']:.1f} & {pct(extra['target']['0.0'][c]['by25'])} & " +
    " & ".join(pct(extra["hold"][str(s)][c]["rate"]) for s in SIG) + r" \\" for c in XC))


def png(path, a):
    """8-bit RGB image from an array indexed [row from the top, column, channel]."""
    a = np.asarray(a, np.uint8)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    raw = b"".join(b"\0" + r.tobytes() for r in a)
    (GEN / path).write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", a.shape[1], a.shape[0], 8, 2, 0, 0, 0))
                             + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


# settling-time maps; the colour stops are repeated in the colour bar of the figure
STOPS = np.array([[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]], float)
G = extra["basin"]
for c, cn in (("LQR10", "Lqr"), ("SAC_CLEAN", "Sac"), ("HYBRID", "Hyb")):
    v = np.array([np.nan if t is None else t for t in G[c]["settle"]]).reshape(G["nv"], G["nx"])[::-1]
    f = np.nan_to_num(v) / 20 * (len(STOPS) - 1)
    i = np.minimum(f.astype(int), len(STOPS) - 2)
    im = STOPS[i] + (STOPS[i + 1] - STOPS[i]) * (f - i)[..., None]
    im[np.isnan(v)] = 226
    png(f"basin_{cn}.png", im.repeat(5, 0).repeat(5, 1))

# bifurcation diagram: stroboscopic x against forcing amplitude
F = phys["bifurcation"]
xs, H_ = np.array(F["x"]), 420
im = np.full((H_, len(F["gamma"]), 3), 255.0)
row = ((1.7 - xs) / 3.4 * H_).astype(int)
for j in range(len(F["gamma"])):
    ok = (row[j] >= 0) & (row[j] < H_)
    im[row[j][ok], j] = 40
png("bifurcation.png", im.repeat(3, 0).repeat(3, 1))
write("lyapunov.dat", "g l\n" + "\n".join(f"{g:.5f} {l:.5f}" for g, l in zip(F["gamma"], F["lambda"])))


# results tables
def table(umax, name):
    out = []
    for s in SIG:
        for i, (c, label) in enumerate(CTRL):
            r = rows[umax, s].get(c)
            if r is None or c == "NONE":
                continue
            best = max(v["capture"] for v in rows[umax, s].values() if v)
            cap = pct(r["capture"])
            cap = rf"\textbf{{{cap}}}" if r["capture"] == best else cap
            ts = "n/a" if r["median_settle_T"] is None else f"{r['median_settle_T']:.2f}"
            setting = {"PYRAGAS": lambda: f"$K={r['gain']:g}$" if r["capture"] else "none effective",
                       "LQR": lambda: f"$R={r['R']:g}$",
                       "HYBRID": lambda: f"$R={r['R']:g},\\ r={r['r']:g}$"}.get(c, lambda: "")()
            head = f"{s:g}" if c == "PYRAGAS" else ""
            out.append(f"{head} & {label} & {cap} & [{100 * r['ci95'][0]:.1f}, {100 * r['ci95'][1]:.1f}] & {ts} & {r['mean_effort']:.4f} & {r['rmse']:.3f} & {setting} \\\\")
        out.append(r"\midrule" if s != 0.02 else "")
    write(name, "\n".join(out))


table(0.03, "table_main.tex")
write("table_large.tex", "\n".join(
    f"{lab} & " + " & ".join(f"{pct(rows[0.15, s][c]['capture'])}" for s in SIG) + " & " +
    " & ".join(f"{rows[0.15, s][c]['mean_effort']:.3f}" for s in SIG) + r" \\"
    for c, lab in CTRL if rows[0.15, 0.0].get(c) and c != "NONE"))
rs = (0.1, 0.15, 0.2, 0.25, 0.3)
write("table_tune.tex", "\n".join(
    f"{R:g} & " + " & ".join((rf"\textbf{{{pct(H['validation'][f'R={R},r={r}']['mean'])}}}" if (R, r) == (H["R"], H["r"]) else
                              pct(H["validation"][f"R={R},r={r}"]["mean"])) for r in rs) + r" \\" for R in (0.1, 1.0, 10.0)))

# 40 T curves
for s, sn in SIG.items():
    c = bench["curves_40T"]["by_sigma"][str(s)]
    write(f"curve_{sn}.dat", "T " + " ".join(SHORT[k] for k in c) + "\n" + "\n".join(
        f"{i + 1} " + " ".join(f"{100 * c[k]['locked'][i]:.2f}" for k in c) for i in range(bench["curves_40T"]["periods"])))

# effort bars
write("effort.dat", "sigma " + " ".join(SHORT[c] for c in SHORT) + "\n" + "\n".join(
    f"{i} " + " ".join(f"{rows[0.03, s][c]['mean_effort']:.5f}" for c in SHORT) for i, s in enumerate(SIG)))

# phase plane
p = phys["params"]
prm, n = (p["d"], p["a"], p["b"], p["g"], p["w"]), phys["steps_per_period"]
sec = section(0.1, 0.0, 0, 200, 3000, n, *prm)
write("section.dat", "x v\n" + "\n".join(f"{x:.4f} {v:.4f}" for x, v in sec))
for k in ("P1-B", "P1-C"):
    S = orb[k]["samples"]
    write(f"orbit_{k[-1]}.dat", "x v\n" + "\n".join(f"{x:.5f} {v:.5f}" for x, v in S[::2] + S[:1]))
_, P = hybrid_tables(np.array(C["samples"]), n, prm, H["R"])
th = np.linspace(0, 2 * math.pi, 121)
axes = []
for k in range(n):
    lam, V = np.linalg.eigh(P[k])
    axes.append((H["r"] / math.sqrt(lam[1]), H["r"] / math.sqrt(lam[0])))
    if k % 32 == 0:
        for tag, r in (("in", H["r"]), ("out", H["r_exit"])):
            e = V @ (np.stack((np.cos(th), np.sin(th))) * (r / np.sqrt(lam))[:, None])
            write(f"ell_{tag}_{k}.dat", "x v ex ev\n" + "\n".join(
                f"{C['samples'][k][0] + a:.5f} {C['samples'][k][1] + b:.5f} {a:.5f} {b:.5f}" for a, b in e.T))
axes = np.array(axes)
w = np.array(Z["w"])  # the two lines |w'e| = reach, clipped to the plotted square
corners = [sign * Z["reach"] * w + side * np.array([-w[1], w[0]]) for sign, side in ((1, -1), (1, 1), (-1, 1), (-1, -1))]
write("strip.dat", "ex ev\n" + "\n".join(f"{q[0]:.4f} {q[1]:.4f}" for q in corners))
for tag, sign in (("a", 1), ("b", -1)):
    foot, along = sign * Z["reach"] * w, np.array([-w[1], w[0]])
    write(f"strip_{tag}.dat", "ex ev\n" + "\n".join(f"{q[0]:.4f} {q[1]:.4f}" for q in (foot - along, foot + along)))
M["axMinLo"], M["axMinHi"] = f"{axes[:, 0].min():.2f}", f"{axes[:, 0].max():.2f}"
M["axMaxLo"], M["axMaxHi"] = f"{axes[:, 1].min():.2f}", f"{axes[:, 1].max():.2f}"

write("numbers.tex", "\n".join(rf"\newcommand{{\{k}}}{{\ensuremath{{{v}}}}}" for k, v in M.items())
      + "\n" + rf"\newcommand{{\orbXraw}}{{{C['s'][0]:.6f}}}\newcommand{{\orbVraw}}{{{C['s'][1]:.6f}}}"
      + rf"\newcommand{{\bifLoraw}}{{{F['gamma'][0]:g}}}\newcommand{{\bifHiraw}}{{{F['gamma'][-1]:g}}}")
print(f"wrote {len(list(GEN.iterdir()))} files to {GEN}")

# the web page: Table 2 and the 40 T curves
page = {"table": [{"sigma": s, "rows": [
    {"id": c, "name": label, "capture": pct(r["capture"]), "ci": [f"{100 * q:.1f}" for q in r["ci95"]],
     "settling": "n/a" if r["median_settle_T"] is None else f"{r['median_settle_T']:.2f}", "effort": f"{r['mean_effort']:.4f}", "rmse": f"{r['rmse']:.3f}",
     "setting": {"PYRAGAS": lambda: f"K = {r['gain']:g}" if r["capture"] else "none effective", "LQR": lambda: f"R = {r['R']:g}",
                 "HYBRID": lambda: f"R = {r['R']:g}, r = {r['r']:g}"}.get(c, lambda: "")()}
    for c, label in CTRL if c != "NONE" for r in [rows[0.03, s][c]]]} for s in SIG],
    "curves": [{"sigma": s, **{c: [round(100 * q, 1) for q in bench["curves_40T"]["by_sigma"][str(s)][c]["locked"]]
                               for c in ("HYBRID", "SAC_CLEAN", "SAC_ROBUST", "LQR")}} for s in SIG]}
(HERE.parent / "frontend/src/results.json").write_text(json.dumps(page))

# the phase-plane and capture figures on their own, cut from the note so they cannot drift from it
if "--png" in sys.argv:
    tex = (HERE / "chronos_note.tex").read_text()
    colours = "\n".join(q for q in tex.splitlines() if q.startswith(r"\definecolor"))
    style = tex[tex.index(r"\pgfplotsset{colormap"):tex.index(r"\input{gen/numbers.tex}")]
    head = (r"\documentclass[varwidth=21cm,border=16pt]{standalone}\usepackage[T1]{fontenc}\usepackage{lmodern,amsmath,pgfplots,xcolor}"
            r"\pgfplotsset{compat=1.17}\usepgfplotslibrary{groupplots}" + colours + style + r"\input{gen/numbers.tex}\begin{document}\centering ")
    for label, name in (("fig:plane", "fig1_phase"), ("fig:curves", "fig2_curves")):
        body = tex[:tex.index(rf"\label{{{label}}}")].rsplit(r"\begin{figure*}[t]", 1)[1].split(r"\caption{")[0].replace(r"\centering", "", 1)
        if name == "fig2_curves":
            body = body.replace("height=4.9cm", "height=7.6cm")  # taller than in the note, to fill a feed image
        src = HERE / f"_{name}.tex"
        src.write_text(head + body + r"\end{document}")
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(["tectonic", "-o", tmp, str(src)], cwd=HERE, check=True, capture_output=True)
            subprocess.run(["pdftoppm", "-png", "-r", "300", "-singlefile", f"{tmp}/_{name}.pdf", str(HERE.parent / "launch" / name)], check=True)
        src.unlink()
        print(f"wrote launch/{name}.png")
