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

DEFAULTS = dict(hi=0.9, hold=3, lo=0.5, release=2, gate=0)
GRID = dict(hi=(0.5, 0.7, 0.8, 0.9, 0.95, 0.98, 0.995), hold=(2, 3, 4),
            lo=(0.3, 0.5, 0.7), release=(1, 2, 4), gate=(0, 5, 30, 60))
# Seconds of the programme muted per hour that a setting may cost, for the
# table of what each allowance buys.
ALLOWED = (5, 10, 30, 60, 120)


def black_near(t, blacks, which, before=4.0, after=1.5):
    """The edge of the black stretch nearest to second t, if one is close."""
    edges = np.asarray(blacks, np.float64).reshape(-1, 2)[:, which]
    near = edges[(edges >= t - before) & (edges <= t + after)]
    return float(near[np.abs(near - t).argmin()]) if len(near) else None


def snap(t, blacks, which):
    edge = black_near(t, blacks, which)
    return float(t) if edge is None else edge


def decide(prob, blacks=(), hi=0.9, hold=3, lo=0.5, release=2, limit=300.0, gate=0):
    """With `gate`, a mute also waits for a black frame: it starts only
    once one has begun within the last `gate` seconds, and while the chance
    stays high it keeps waiting for one. A break nearly always starts at a
    black frame; most of what the model mistakes for one does not."""
    out, muted, since, armed = [], False, 0.0, True
    high = low = 0
    prob = np.asarray(prob)
    unknown = np.flatnonzero(np.isnan(prob))
    prob = prob[:unknown[0]] if len(unknown) else prob
    # Plain lists: this loop runs for every setting in the grid.
    for s, (hot, cold) in enumerate(zip((prob >= hi).tolist(), (prob <= lo).tolist())):
        known = s + 1 + LOOKAHEAD            # when second s's call is in hand
        high = high + 1 if hot else 0
        low = low + 1 if cold else 0
        if low:
            armed = True
        if (not muted and armed and high >= hold and
                (not gate or black_near(known, blacks, 0, gate, 0) is not None)):
            start = snap(s - high + 1, blacks, 0)
            out.append(("MUTE", start, float(known)))
            # The limit counts from the decision: with the gate, the start
            # can lie minutes back, where the chance first rose.
            muted, since = True, float(known)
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
    # The unsure time that is not also inside a marked break.
    own = clip(subtract([tuple(u) for u in rec.get("unsure", [])], rec["breaks"]), 0.0, end)
    r = score(marks, list(rec["breaks"]) + [list(u) for u in own], 0.0, end, end)
    if own:
        muted = clip(mute_intervals(marks, end), 0.0, end)
        r["ad_s"] = round(r["ad_s"] - length(own), 1)
        r["ad_muted_s"] = round(r["ad_muted_s"] - length(subtract(own, subtract([(0.0, end)], muted))), 1)
        r["ad_share"] = round(r["ad_muted_s"] / r["ad_s"], 3) if r["ad_s"] else None
        r["show_s"] = round(r["show_s"] + length(own), 1)
        starts = {round(u[0], 1) for u in own}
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


def grid(recs, probs):
    """Every rule setting, with its score on each recording."""
    out = []
    for values in itertools.product(*GRID.values()):
        params = dict(zip(GRID, values))
        if params["lo"] <= params["hi"]:
            out.append((params, [score_recording(r, p, **params) for r, p in zip(recs, probs)]))
    return out


def sweep(scored):
    """The settings best first: those within the wrong-mute budget by ad
    time caught, then the rest by the least show muted."""
    rows = [(params, total(per)) for params, per in scored]
    rows.sort(key=lambda x: (not passes(x[1]),
                             -(x[1]["ad_share"] or 0) if passes(x[1]) else x[1]["false_mute_s"],
                             x[1]["false_mute_s"]))
    return rows


def best(scored, idx, per_hour):
    """The setting that catches the most ad time on recordings `idx` while
    muting at most `per_hour` seconds of the programme an hour; if none
    keeps to that, the one that mutes the least."""
    totals = [total([per[i] for i in idx]) for _, per in scored]
    ok = [k for k, t in enumerate(totals) if t["false_mute_s"] <= per_hour * t["hours"]]
    if ok:
        return max(ok, key=lambda k: (totals[k]["ad_share"] or 0, -totals[k]["false_mute_s"]))
    return min(range(len(totals)), key=lambda k: totals[k]["false_mute_s"])


def frontier(scored, groups):
    """What each allowance buys. "all": the setting chosen on every
    recording and scored on the same ones, which flatters it. "honest":
    each group (a channel, or a recording) scored with the setting chosen
    on the other groups, as a new channel would be."""
    every = range(len(groups))
    out = []
    for per_hour in ALLOWED:
        k = best(scored, every, per_hour)
        rows = []
        for g in sorted(set(groups)):
            q = best(scored, [i for i in every if groups[i] != g], per_hour)
            rows += [scored[q][1][i] for i in every if groups[i] == g]
        out.append({"allowed_per_hour": per_hour, "rules": scored[k][0],
                    "all": total(scored[k][1]), "honest": total(rows)})
    return out


def print_frontier(rows):
    print("show muted allowed  |  rules chosen and scored on all        |  chosen without the scored group")
    f = lambda t: (f"{t['false_mutes']:3d} wrong, {t['false_mute_s']:6.1f} s, longest "
                   f"{t['longest_false_mute_s']:5.1f} s, ad {100 * (t['ad_share'] or 0):4.1f}%")
    for r in rows:
        print(f"  {r['allowed_per_hour']:4d} s an hour    |  {f(r['all'])}  |  {f(r['honest'])}")
