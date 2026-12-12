"""How long the detector takes to learn a channel's logo after tuning, and
whether starting from the logo learned the last time that channel was
watched helps.

    python tunes.py [gap_s] truth/*.json
    python tunes.py --from earlier.json later.json

The first form tunes in again and again within each recording: every 5
minutes from 10 minutes in, it starts the detector cold, and warm from what
it had learned watching the same recording up to gap_s (default 300) before,
as after switching away and back. The second form learns over all of an
earlier recording of the channel, then starts on the later one.

Prints, cold and warm, over the first 10 minutes after each tune: seconds to
the first trusted logo (median), false mutes and the share of ad time muted.
"""
import json
import statistics
import sys

import numpy as np

from detect import FPS, replay
from score import score

WINDOW_S = 600.0
STEP_S = 300.0


def first_logo(det, t0):
    return next((round(t - t0, 1) for t, _, used, _ in det.trace if used), None)


def tune(tr, start, learned):
    det, dur = replay(tr["npz"], learned=learned, start_s=start, end_s=start + WINDOW_S,
                      boundaries=tr.get("boundaries", ()))
    r = score(det.decisions, tr["breaks"], start, min(dur, start + WINDOW_S), dur)
    return first_logo(det, start), r


def summary(runs):
    logo = [x for x, _ in runs if x is not None]
    ad = sum(r["ad_s"] for _, r in runs)
    return {"tunes": len(runs),
            "median_logo_after_s": statistics.median(logo) if logo else None,
            "no_logo_in_10_min": sum(x is None for x, _ in runs),
            "false_mutes": sum(r["false_mutes"] for _, r in runs),
            "false_mute_s": round(sum(r["false_mute_s"] for _, r in runs), 1),
            "ad_share": round(sum(r["ad_muted_s"] for _, r in runs) / ad, 3) if ad else None,
            "ad_s": round(ad, 1)}


def main():
    args = sys.argv[1:]
    cold, warm = [], []
    if args[0] == "--from":
        before, tr = (json.load(open(f)) for f in args[1:3])
        learnt, _ = replay(before["npz"], boundaries=before.get("boundaries", ()))
        cold.append(tune(tr, 0.0, None))
        warm.append(tune(tr, 0.0, learnt.learned()))
    else:
        gap = float(args[0]) if not args[0].endswith(".json") else 300.0
        for f in (a for a in args if a.endswith(".json")):
            tr = json.load(open(f))
            dur = len(np.load(tr["npz"])["mean"]) / FPS
            start = 600.0
            while start + WINDOW_S <= dur:
                learnt, _ = replay(tr["npz"], end_s=start - gap,
                                   boundaries=tr.get("boundaries", ()))
                cold.append(tune(tr, start, None))
                warm.append(tune(tr, start, learnt.learned()))
                start += STEP_S
    print(json.dumps({"cold": summary(cold), "warm": summary(warm)}))


if __name__ == "__main__":
    main()
