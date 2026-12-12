"""How many ads aired more than once across the recordings, and how much
ad time a fingerprint of earlier airings could have recognised.

    python repeats.py truth/*.json

Ad time is the hand-checked breaks. Once a second, each ad frame becomes a
small normalised thumbnail. A stretch of ad time is a repeat when at least
`MIN_RUN` seconds of it match, second by second, a stretch elsewhere (on any
channel, or in another break of the same one). Flat frames, such as black
or a plain card, are left out, since they match anything. Video only: the
same ad is the same pictures, and the thumbnails are already saved by
extract.py.
"""
import json
import sys
from datetime import datetime

import numpy as np

from detect import FPS
MATCH = 0.95      # cosine of two thumbnails of the same picture
MIN_RUN = 5       # seconds of matching pictures to call it the same ad
MIN_SPREAD = 8.0  # thumbnails flatter than this are left out


def descriptors(thumbs):
    small = thumbs.reshape(len(thumbs), 18, 3, 32, 3).mean(axis=(2, 4))
    flat = small.reshape(len(small), -1).astype(np.float32)
    spread = flat.std(axis=1)
    flat = flat - flat.mean(axis=1, keepdims=True)
    return flat / (np.linalg.norm(flat, axis=1, keepdims=True) + 1e-6), spread


def ad_frames(tr):
    """Every ad frame (5 a second): wall-clock time, recording, break and
    descriptor (zero for a flat frame, so that it matches nothing)."""
    d = np.load(tr["npz"])
    desc, spread = descriptors(d["thumbs"])
    desc[spread < MIN_SPREAD] = 0
    # record.sh writes when the recording started beside it.
    t0 = datetime.fromisoformat(open(tr["ts"] + ".start").read().strip()).timestamp()
    out = []
    for b, (s, e) in enumerate(tr["breaks"]):
        for n in range(int(np.ceil(s * FPS)), min(int(e * FPS), len(desc))):
            out.append((t0 + n / FPS, tr["name"], b, desc[n]))
    return out


def main():
    frames = []
    for f in [a for a in sys.argv[1:] if a.endswith(".json")]:
        frames += ad_frames(json.load(open(f)))
    frames.sort(key=lambda r: r[0])
    B = np.array([r[3] for r in frames], np.float32)
    bwhen = np.array([r[0] for r in frames])
    codes = {k: i for i, k in enumerate(dict.fromkeys((r[1], r[2]) for r in frames))}
    bkey = np.array([codes[(r[1], r[2])] for r in frames])
    # One frame a second is compared with every frame, so that two airings
    # sampled up to 0.1 s apart still line up.
    sec = np.nonzero(np.abs(bwhen * FPS - np.round(bwhen) * FPS) < 0.5)[0]
    sec = sec[np.linalg.norm(B[sec], axis=1) > 0]
    n = len(sec)
    when, kc = bwhen[sec], bkey[sec]
    nb = len(B)
    # match[i, j]: second i matches frame j of another break, and so do the
    # next MIN_RUN - 1 seconds, each against the frame a second later (or
    # one frame either side of it).
    match = np.zeros((n, nb), bool)
    # Recordings made at the same time share clock times: key by break too.
    pos = {(bkey[j], round(t * FPS)): j for j, t in enumerate(bwhen)}
    for c in range(0, n, 512):
        rows = sec[c:c + 512]
        ok = (B[rows] @ B.T >= MATCH) & (bkey[rows][:, None] != bkey[None, :])
        for r, i in enumerate(rows):
            for j in np.nonzero(ok[r])[0]:
                good = True
                for k in range(1, MIN_RUN):
                    a = pos.get((bkey[i], round((bwhen[i] + k) * FPS)))
                    if a is None:
                        good = False
                        break
                    cands = [pos.get((bkey[j], round((bwhen[j] + k) * FPS) + o))
                             for o in (-1, 0, 1)]
                    if not any(b is not None and B[a] @ B[b] >= MATCH for b in cands):
                        good = False
                        break
                if good:
                    match[c + r, j] = True
    # Spread each run over the seconds it covers.
    any_match = np.zeros(n, bool)
    earlier = np.zeros(n, bool)
    sidx = {(kc[i], round(t * FPS)): i for i, t in enumerate(when)}
    pairs = []
    for i, j in zip(*np.nonzero(match)):
        for k in range(MIN_RUN):
            a = sidx.get((kc[i], round((when[i] + k) * FPS)))
            if a is None:
                continue
            any_match[a] = True
            if bwhen[j] < when[i]:
                earlier[a] = True
            pairs.append((a, bkey[j], bwhen[j] + k))
    key = [(frames[i][1], frames[i][2]) for i in sec]

    # Group the repeated seconds into airings (consecutive seconds in one
    # break), then join airings that match each other into one ad.
    airing = np.full(n, -1)
    count, last = 0, {}
    for i in range(n):
        if not any_match[i]:
            continue
        p = last.get(kc[i])
        if p is not None and when[i] - when[p] <= 3:
            airing[i] = airing[p]
        else:
            airing[i] = count
            count += 1
        last[kc[i]] = i
    parent = list(range(count))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    by_time = {(kc[i], round(when[i])): i for i in range(n)}
    for i, bk, t in pairs:
        j = by_time.get((bk, round(t)))
        if j is None or airing[j] < 0:
            continue
        a, b = find(airing[i]), find(airing[j])
        if a != b:
            parent[a] = b
    groups = {}
    for a in range(count):
        groups.setdefault(find(a), []).append(a)
    multi = [g for g in groups.values() if len(g) > 1]
    first = {}
    for i in range(n):
        if airing[i] >= 0:
            first.setdefault(airing[i], key[i][0].rsplit("-", 1)[1])
    if "-v" in sys.argv:
        for g in multi:
            print([(key[i][0][-4:], round(when[i] % 86400)) for a in g
                   for i in [int(np.nonzero(airing == a)[0][0])]])
    print(json.dumps({
        "ad_seconds_compared": n,
        "ads_seen_more_than_once": len(multi),
        "airings_of_those_ads": sum(len(g) for g in multi),
        "airings_per_ad": sorted((len(g) for g in multi), reverse=True),
        "ads_on_more_than_one_channel": sum(len({first[a] for a in g}) > 1 for g in multi),
        "share_of_ad_time_aired_before": round(float(earlier.mean()), 3) if n else None,
        "share_of_ad_time_with_a_repeat": round(float(any_match.mean()), 3) if n else None,
    }, indent=1))


if __name__ == "__main__":
    main()
