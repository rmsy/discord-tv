"""Score detector decisions against hand-checked break times.

A page plays BUDGET_S behind the server, so a decision made at most that
long after the moment it applies from still takes effect from that moment.
A later decision takes effect BUDGET_S before it was made. An unmute that
comes late keeps the show muted, which counts as a false mute.

Show time within TOL_S of a true edge is not counted either way: the true
edges are only known to a frame or two.
"""
BUDGET_S = 6.0
TOL_S = 0.5
NEXT_S = 10.0


def mute_intervals(decisions, duration, budget=BUDGET_S):
    out, start = [], None
    for kind, applies, at in decisions:
        eff = max(applies, at - budget)
        if kind == "MUTE":
            start = eff
        elif start is not None:
            out.append((start, max(eff, start)))
            start = None
    if start is not None:
        out.append((start, duration))
    return out


def clip(intervals, lo, hi):
    return [(max(a, lo), min(b, hi)) for a, b in intervals if min(b, hi) > max(a, lo)]


def subtract(intervals, holes):
    out = []
    for a, b in intervals:
        pieces = [(a, b)]
        for h0, h1 in holes:
            nxt = []
            for x, y in pieces:
                if h1 <= x or h0 >= y:
                    nxt.append((x, y))
                else:
                    if x < h0:
                        nxt.append((x, h0))
                    if h1 < y:
                        nxt.append((h1, y))
            pieces = nxt
        out += pieces
    return out


def length(intervals):
    return sum(b - a for a, b in intervals)


def score(decisions, breaks, lo, hi, duration, budget=BUDGET_S):
    """Measures for the window [lo, hi) of one recording."""
    muted = clip(mute_intervals(decisions, duration, budget), lo, hi)
    brk = clip(breaks, lo, hi)
    slack = [(s - TOL_S, s + TOL_S) for b in breaks for s in b]
    false = [p for p in subtract(muted, brk + slack) if p[1] - p[0] >= 0.2]
    # Pieces closer than 1 s are one false mute.
    merged = []
    for a, b in false:
        if merged and a - merged[-1][1] < 1.0:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    # A false mute that ends or starts within NEXT_S of a true edge is the
    # show muted beside a break (a bumper, or the logo back late); the rest
    # is the show muted in the middle of a programme.
    edges = [x for b in breaks for x in b]
    beside = [m for m in merged if any(e - NEXT_S <= m[0] and m[1] <= e + NEXT_S for e in edges)]
    caught = length(subtract(brk, subtract([(lo, hi)], muted)))
    lags = []
    for s, e in breaks:
        if not (lo <= s < hi):
            continue
        mute = next((at for k, a, at in decisions if k == "MUTE" and s - 30 <= a < e), None)
        unmute = next((at for k, a, at in decisions if k == "UNMUTE" and e - 30 <= a <= e + 60
                       and at >= (mute or 0)), None)
        lags.append({"break": [round(s, 1), round(e, 1)],
                     "mute_lag": None if mute is None else round(mute - s, 1),
                     "unmute_lag": None if unmute is None else round(unmute - e, 1)})
    return {
        "false_mutes": len(merged),
        "false_mute_s": round(length(merged), 1),
        "longest_false_mute_s": round(max((b - a for a, b in merged), default=0.0), 1),
        "false_mute_at": [[round(a, 1), round(b, 1)] for a, b in merged],
        "beside_break": len(beside),
        "beside_break_s": round(length(beside), 1),
        "ad_s": round(length(brk), 1),
        "ad_muted_s": round(caught, 1),
        "ad_share": round(caught / length(brk), 3) if brk else None,
        "show_s": round((hi - lo) - length(brk), 1),
        "edges": lags,
    }
