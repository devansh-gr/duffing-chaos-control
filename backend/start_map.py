"""Map shown at /lab/: how long the hybrid needs from each starting position and speed, without noise.

    .venv/bin/python start_map.py          # about 3 min; writes frontend/public/start_map.png

Grey level = settling time in tenths of a forcing period; 255 = not captured within 25 periods (benchmark capture rule).
Cell centres: x = -2.4 + (i + 0.5) * 4.8 / NX, v = 1.8 - (j + 0.5) * 3.6 / NV, starting at forcing phase 0.
"""
import json
import struct
import zlib

import numpy as np
import torch

from benchmark import ART, HOLD, PERIODS, hybrid_tables, sac_policy
from chronos.torch_env import CAPTURE_TOL, REPEAT, Duffing

NX, NV = 640, 480
phys = json.loads((ART / "physics_default.json").read_text())
p, n = phys["params"], phys["steps_per_period"]
prm = (p["d"], p["a"], p["b"], p["g"], p["w"])
orbit = np.array(next(o for o in phys["orbits"] if o["id"] == "P1-C")["samples"])
hyb = json.loads((ART / "benchmark_summary.json").read_text())["hybrid"]["0.03"]
policy = sac_policy(ART / "sac_policy_p1_umax0.03_clean.json")
K, P = (torch.as_tensor(a, dtype=torch.float64) for a in hybrid_tables(orbit, n, prm, hyb["R"]))
x = -2.4 + (torch.arange(NX, dtype=torch.float64) + 0.5) * 4.8 / NX
v = 1.8 - (torch.arange(NV, dtype=torch.float64) + 0.5) * 3.6 / NV
V, X = torch.meshgrid(v, x, indexing="ij")

env = Duffing(prm, orbit, n, 0.03, dtype=torch.float64)
env.reset(X.reshape(-1), V.reshape(-1))
inside, settle = torch.zeros(NX * NV, dtype=torch.bool), torch.zeros(NX * NV, dtype=torch.float64)
for k in range(PERIODS * n):
    e = env.error()
    if k % REPEAT == 0:
        u = env.umax * policy(env.obs())
    Pk = P[k % n]
    lev = Pk[0, 0] * e[:, 0] ** 2 + 2 * Pk[0, 1] * e[:, 0] * e[:, 1] + Pk[1, 1] * e[:, 1] ** 2
    inside = torch.where(inside, lev <= hyb["r_exit"] ** 2, lev <= hyb["r"] ** 2)
    env.step(torch.where(inside, (-(e * K[k % n]).sum(-1)).clamp(-env.umax, env.umax), u))
    settle[env.error().norm(dim=-1) >= CAPTURE_TOL] = (k + 1) / n
caught = settle <= PERIODS - HOLD
out = torch.where(caught, (settle * 10).round().clamp(max=250), torch.tensor(255.0, dtype=torch.float64)).to(torch.uint8)
chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
rows = b"".join(b"\0" + r.tobytes() for r in out.reshape(NV, NX).numpy())
(ART.parents[1] / "frontend/public/start_map.png").write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", NX, NV, 8, 0, 0, 0, 0))
                                                                + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))
print(f"captured {100 * caught.double().mean():.1f}% of {NX * NV} starts; median {settle[caught].median():.1f} periods")
