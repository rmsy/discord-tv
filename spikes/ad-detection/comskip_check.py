"""How Comskip's proposed breaks compare with the hand-checked ones.

    python comskip_check.py truth/*.json

Comskip's .edl is looked for beside the recording's .npz, in cs/. For each
recording: true breaks Comskip found (overlapping), missed, and proposed
breaks with no true break under them; true edges Comskip placed within 2 s
and within 6 s; and seconds of show Comskip would have cut.
"""
import json
import os
import sys

from score import length, subtract


def edl(path):
    out = []
    if os.path.exists(path):
        for line in open(path):
            parts = line.split()
            if len(parts) >= 2:
                out.append((float(parts[0]), float(parts[1])))
    return out


def main():
    total = {}
    for f in sys.argv[1:]:
        tr = json.load(open(f))
        w = os.path.dirname(tr["npz"])
        cs = edl(os.path.join(w, "cs", tr["name"] + ".edl"))
        br = [tuple(b) for b in tr["breaks"]]
        edges = [x for b in br for x in b]
        cedges = [x for b in cs for x in b]

        def hit(a, bs):
            return any(min(a[1], b[1]) > max(a[0], b[0]) for b in bs)

        def near(x, tol):
            return any(abs(x - y) <= tol for y in cedges)

        r = {
            "true_breaks": len(br),
            "found": sum(hit(b, cs) for b in br),
            "missed": sum(not hit(b, cs) for b in br),
            "proposed_not_a_break": sum(not hit(c, br) for c in cs),
            "true_edges": len(edges),
            "edges_within_2s": sum(near(x, 2) for x in edges),
            "edges_within_6s": sum(near(x, 6) for x in edges),
            "show_s_cut": round(length(subtract(cs, br)), 1),
            "ad_s": round(length(br), 1),
            "ad_s_cut": round(length(br) - length(subtract(br, cs)), 1),
        }
        print(tr["name"], json.dumps(r))
        for k, v in r.items():
            total[k] = total.get(k, 0) + v
    print("TOTAL", json.dumps({k: round(v, 1) for k, v in total.items()}))


if __name__ == "__main__":
    main()
