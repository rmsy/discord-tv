"""Turn the model's second-by-second chance of ad into mutes and unmutes,
and score them as ticket 384 scored its detector.

These are plain rules, kept apart from the model so they can be read and
changed: a mute starts only after the chance has stayed high for a few
seconds (and, if asked, only at a black frame), ends as soon as it has
stayed low for a couple, and never runs past a limit. Each edge is moved
to the black frame beside it when there is one, since that is where a
break really starts and ends.

A decision is (kind, applies, at): what, the second it applies from, and
when it was known. `score.py` from the first check does the rest.
"""
import itertools
import os
import sys

import numpy as np

from model import LOOKAHEAD

# The scoring is ticket 384's, read from its spike so both are judged alike.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ad-detection"))
from score import clip, length, mute_intervals, score, subtract  # noqa: E402

DEFAULTS = dict(hi=0.9, hold=3, lo=0.5, release=2, limit=300.0, gate=False)
GRID = dict(hi=(0.5, 0.7, 0.8, 0.9, 0.95, 0.98, 0.995), hold=(2, 3, 4),
            lo=(0.3, 0.5, 0.7), release=(1, 2, 4), gate=(False, True))


def black_near(t, blacks, which, before=4.0, after=1.5):
    """The edge of the black stretch nearest to second t, if one is close."""
    near = [b[which] for b in blacks if t - before <= b[which] <= t + after]
    return float(min(near, key=lambda x: abs(x - t))) if near else None


def snap(t, blacks, which):
    edge = black_near(t, blacks, which)
    return float(t) if edge is None else edge


def decide(prob, blacks=(), hi=0.9, hold=3, lo=0.5, release=2, limit=300.0, gate=False):
    """With `gate`, a mute starts only where a black frame is: a high chance
    that begins with no black frame beside it is let pass, until the chance
    has dropped again."""
    out, muted, since, armed = [], False, 0.0, True
    high = low = 0
    for s, p in enumerate(prob):
        if np.isnan(p):
            break
        known = s + 1 + LOOKAHEAD            # when second s's call is in hand
        high = high + 1 if p >= hi else 0
        low = low + 1 if p <= lo else 0
        if low:
            armed = True
        if (gate and not muted and armed and high >= hold
                and black_near(s - hold + 1, blacks, 0) is None):
            armed = False
        if not muted and armed and high >= hold:
            start = snap(s - hold + 1, blacks, 0)
            out.append(("MUTE", start, float(known)))
            muted, since = True, start
        elif muted and low >= release:
            out.append(("UNMUTE", snap(s - release + 1, blacks, 1), float(known)))
            muted = False
        elif muted and known - since >= limit:
            # Too long for a break: let the sound back, and do not mute
            # again until the chance has dropped.
            out.append(("UNMUTE", float(known), float(known)))
            muted, armed = False, False
    return out


def score_recording(rec, prob, **params):
    """Ticket 384's score, with stretches marked "unsure" counted neither
    way: a mute there is not a wrong mute, and it is not ad time to catch.
    `score` takes them as breaks, which keeps them out of the wrong mutes,
    and their seconds are then taken back out of the ad time."""
    marks = decide(prob, rec["blacks"], **params)
    end = float(rec["seconds"])
    unsure = [tuple(u) for u in rec.get("unsure", [])]
    r = score(marks, list(rec["breaks"]) + [list(u) for u in unsure], 0.0, end, end)
    if unsure:
        own = clip(subtract(unsure, rec["breaks"]), 0.0, end)
        muted = clip(mute_intervals(marks, end), 0.0, end)
        r["ad_s"] = round(r["ad_s"] - length(own), 1)
        r["ad_muted_s"] = round(r["ad_muted_s"] - length(subtract(own, subtract([(0.0, end)], muted))), 1)
        r["ad_share"] = round(r["ad_muted_s"] / r["ad_s"], 3) if r["ad_s"] else None
        r["show_s"] = round(r["show_s"] + length(own), 1)
        starts = {round(u[0], 1) for u in unsure}
        r["edges"] = [e for e in r["edges"] if e["break"][0] not in starts]
    r["name"], r["channel"] = rec["name"], rec["channel"]
    return r


def total(rows):
    ad = sum(r["ad_s"] for r in rows)
    return {
        "false_mutes": sum(r["false_mutes"] for r in rows),
        "false_mute_s": round(sum(r["false_mute_s"] for r in rows), 1),
        "longest_false_mute_s": max((r["longest_false_mute_s"] for r in rows), default=0.0),
        "ad_share": round(sum(r["ad_muted_s"] for r in rows) / ad, 3) if ad else None,
        "ad_s": round(ad, 1),
        "hours": round(sum(r["ad_s"] + r["show_s"] for r in rows) / 3600, 2),
    }


def passes(t, longest=5.0, per_10h=10.0):
    """The wrong-mute budget the options doc suggests: none longer than 5 s,
    and under 10 s of show muted per 10 hours."""
    return (t["longest_false_mute_s"] <= longest
            and t["false_mute_s"] <= per_10h * max(t["hours"], 1.0) / 10)


def sweep(recs, probs):
    """Every rule setting scored over the recordings, best first: settings
    within the wrong-mute budget by ad time caught, then the rest by the
    least show muted."""
    rows = []
    for values in itertools.product(*GRID.values()):
        params = dict(zip(GRID, values))
        if params["lo"] > params["hi"]:
            continue
        t = total([score_recording(r, p, **params) for r, p in zip(recs, probs)])
        rows.append((params, t))
    rows.sort(key=lambda x: (not passes(x[1]),
                             -(x[1]["ad_share"] or 0) if passes(x[1]) else x[1]["false_mute_s"],
                             x[1]["false_mute_s"]))
    return rows
