"""Snap hand-placed break edges to the full-rate black frames beside them.

    python snap.py truth/*.json

An edge placed by eye from 5 frames a second is good to about 0.2 s. When a
black stretch of the full-rate video lies within 1.5 s, a break start moves
to where the black begins and a break end to where it ends. Edges with no
black beside them (a hard cut) stay as placed. Rewrites the files, keeping
the edges as placed under "placed".
"""
import json
import sys

import numpy as np

NEAR = 1.5


def main():
    for f in sys.argv[1:]:
        tr = json.load(open(f))
        placed = tr.get("placed", tr["breaks"])
        blacks = np.load(tr["npz"])["blacks"]
        out = []
        for s, e in placed:
            bs = [b for b in blacks if abs(b[0] - s) <= NEAR]
            be = [b for b in blacks if abs(b[1] - e) <= NEAR]
            s2 = min(b[0] for b in bs) if bs else s
            e2 = max(b[1] for b in be) if be else e
            out.append([round(float(s2), 2), round(float(e2), 2)])
        tr["placed"], tr["breaks"] = placed, out
        json.dump(tr, open(f, "w"), indent=1)
        print(tr["name"], [(p, o) for p, o in zip(placed, out) if p != o])


if __name__ == "__main__":
    main()
