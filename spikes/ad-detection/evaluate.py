"""Run the detector over recordings with checked break times and score it.

    python evaluate.py [--held-out | --all] [key=value ...] truth/*.json

Each truth file names its .npz and its breaks. The detector always runs from
the start of the recording, as it would live. Without a flag, only the first
hour is scored (the tuning hours); with --held-out, only what follows it;
with --all, the whole recording (the extra channels, never used to tune).
"""
import json
import sys

import numpy as np

from detect import replay
from score import score


def evaluate(files, part="tune", **params):
    rows = []
    for f in files:
        tr = json.load(open(f))
        det, dur = replay(tr["npz"], boundaries=tr.get("boundaries", ()), **params)
        lo, hi = {"tune": (0.0, min(3600.0, dur)), "held-out": (3600.0, dur),
                  "all": (0.0, dur)}[part]
        if hi <= lo:
            continue
        r = score(det.decisions, tr["breaks"], lo, hi, dur)
        r["name"], r["channel"] = tr["name"], tr["channel"]
        r["decisions"] = [[k, round(a, 1), round(at, 1)] for k, a, at in det.decisions]
        trace = np.array([x[1] for x in det.trace])
        first = np.argmax(~np.isnan(trace)) / 5 if (~np.isnan(trace)).any() else None
        r["logo_first_learned_s"] = first
        r["logo_known_share"] = round(float((~np.isnan(trace)).mean()), 3)
        rows.append(r)
    return rows


def total(rows):
    ad = sum(r["ad_s"] for r in rows)
    return {
        "false_mutes": sum(r["false_mutes"] for r in rows),
        "false_mute_s": round(sum(r["false_mute_s"] for r in rows), 1),
        "longest_false_mute_s": max((r["longest_false_mute_s"] for r in rows), default=0),
        "ad_share": round(sum(r["ad_muted_s"] for r in rows) / ad, 3) if ad else None,
        "ad_s": ad,
        "beside_break": sum(r["beside_break"] for r in rows),
        "beside_break_s": round(sum(r["beside_break_s"] for r in rows), 1),
    }


def main():
    args = sys.argv[1:]
    part = "held-out" if "--held-out" in args else "all" if "--all" in args else "tune"
    params = {k: float(v) for k, v in (a.split("=", 1) for a in args if "=" in a)}
    files = [a for a in args if a.endswith(".json")]
    rows = evaluate(files, part, **params)
    for r in rows:
        print(json.dumps({k: r[k] for k in ("name", "false_mutes", "false_mute_s",
              "longest_false_mute_s", "false_mute_at", "beside_break", "ad_share", "ad_s",
              "logo_first_learned_s", "logo_known_share")}))
        for e in r["edges"]:
            print("   ", e)
        print("    decisions:", r["decisions"])
    print("TOTAL", json.dumps(total(rows)))


if __name__ == "__main__":
    main()
