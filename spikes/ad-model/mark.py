"""Tools for marking a recording's breaks by eye. Times are seconds from the
first picture, the clock `features.py` uses.

    python mark.py sheets <video> <out-dir>
        One small picture every 10 s, ten to a row and nine rows: sheet k
        (ov-k.jpg, k from 0) covers k*900 s to (k+1)*900 s, left to right.

    python mark.py strip <video> <from> <to> <out.jpg> [step]
        Every `step` seconds (default 0.5) between two moments, six to a
        row: picture n shows second from + n*step.

    python mark.py draft <features-folder>
        Proposes breaks from the cues alone: runs of black frames with
        silence, 4 to 125 s apart. Only a place to start looking: it misses
        breaks with no black frame and proposes some inside programmes.

    python mark.py snap <truth.json> <features-folder>
        Moves each edge to the black stretch within 1.5 s of it: a start to
        where the black begins, an end to where it ends. Keeps the edges as
        placed under "placed".

What counts as a break (the rule from ticket 384's findings): from the
first ad, promo or station ident to the first frame of the programme.
Channel promos and idents inside a break, a squeeze-back, and the card
between films are break. Show bumpers, production logos and a station's
own segments inside its newscast are programme. A stretch that cannot be
called goes under "unsure", which training and scoring leave out.

The pictures show a broadcast: write them outside the repo.
"""
import json
import os
import subprocess
import sys

import numpy as np

import media


def sheets(video, out):
    # round=up: each picture is the first frame of its slot. With round=down
    # ffmpeg keeps the last one, and every time read off a sheet is late.
    os.makedirs(out, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", video, "-map", "0:v:0", "-vf",
                    "setpts=PTS-STARTPTS,fps=1/10:round=up,scale=160:90,"
                    "drawbox=w=iw:h=ih:color=white:t=1,tile=10x9",
                    "-q:v", "4", "-start_number", "0", os.path.join(out, "ov-%02d.jpg")],
                   check=True)


def strip(video, start, end, out, step=0.5):
    # -ss counts from the file's first packet, which is the sound's when the
    # sound leads: add the lead to land on the picture's clock.
    seek = max(start + max(media.audio_lead(video), 0.0), 0.0)
    # setpts: the first frame after a seek is not stamped exactly 0, and
    # without it every picture comes up to one step late.
    count = int((end - start) / step) + 1
    rows = -(-count // 6)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{seek:.3f}", "-i", video,
                    "-map", "0:v:0", "-frames:v", "1", "-vf",
                    f"setpts=PTS-STARTPTS,fps={1 / step}:round=up,scale=256:144,"
                    f"drawbox=w=iw:h=ih:color=white:t=1,tile=6x{rows}",
                    "-q:v", "3", out], check=True)
    print(f"{out}: {count} pictures from {start} s, {step} s apart, six to a row")


def cut_points(cues):
    """Seconds where a black stretch and silence coincide."""
    lv = cues["levels"]
    quiet = np.where(lv < -60)[0] * media.LEVEL_STEP
    out = []
    for a, b in cues["blacks"]:
        if len(quiet) and np.any((quiet >= a - 0.5) & (quiet <= b + 0.5)):
            out.append((float(a), float(b)))
    return out


def draft(folder):
    cues = np.load(os.path.join(folder, "cues.npz"))
    points, runs = cut_points(cues), []
    for a, b in points:
        if runs and 4 <= a - runs[-1][-1][1] <= 125:
            runs[-1].append((a, b))
        elif not runs or a - runs[-1][-1][1] > 125:
            runs.append([(a, b)])
    breaks = [[round(r[0][0], 2), round(r[-1][1], 2)] for r in runs
              if len(r) >= 3 and r[-1][1] - r[0][0] >= 45]
    print(json.dumps({"breaks": breaks, "cut_points": [round(a, 1) for a, _ in points]}))


def snap(truth_path, folder, near=1.5):
    tr = json.load(open(truth_path))
    if "placed" in tr:
        # Snapping again would start from the edges as first placed and
        # undo every correction made to "breaks" since.
        raise SystemExit(f"{tr['name']} is already snapped: correct \"breaks\" by hand")
    blacks = np.load(os.path.join(folder, "cues.npz"))["blacks"]
    placed = tr["breaks"]
    out = []
    for s, e in placed:
        bs = [b for b in blacks if abs(b[0] - s) <= near]
        be = [b for b in blacks if abs(b[1] - e) <= near]
        out.append([round(float(min(b[0] for b in bs)) if bs else s, 2),
                    round(float(max(b[1] for b in be)) if be else e, 2)])
    tr["placed"], tr["breaks"] = placed, out
    json.dump(tr, open(truth_path, "w"), indent=1)
    print(tr["name"], [(p, o) for p, o in zip(placed, out) if list(p) != o])


def main():
    what, args = sys.argv[1], sys.argv[2:]
    if what == "sheets":
        sheets(*args)
    elif what == "strip":
        strip(args[0], float(args[1]), float(args[2]), args[3],
              float(args[4]) if len(args) > 4 else 0.5)
    elif what == "draft":
        draft(args[0])
    elif what == "snap":
        snap(*args)
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
