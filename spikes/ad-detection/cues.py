"""Black frames and silences near given times, to place a break edge.

    python cues.py <file.npz> <t> [<t> ...]

Prints, for each time, the runs of black frames and of silence within 20 s.
"""
import sys

import numpy as np

from detect import DEFAULTS, FPS


def runs(flags, times):
    out, start, prev = [], None, None
    for f, t in zip(flags, times):
        if f and start is None:
            start = t
        if not f and start is not None:
            out.append((start, prev))
            start = None
        prev = t
    if start is not None:
        out.append((start, prev))
    return out


def main():
    d = np.load(sys.argv[1])
    t = np.arange(len(d["mean"])) / FPS
    black = runs((d["mean"] < DEFAULTS["black_mean"]) & (d["std"] < DEFAULTS["black_std"]), t)
    lv = d["levels"]
    # Quieter than normal speech, not only the detector's silence (-70 dB),
    # to show where the sound fades out around an edge.
    silent = runs(lv[:, 1] < -50, lv[:, 0])
    for x in map(float, sys.argv[2:]):
        b = [f"{a:.1f}-{e:.1f}" for a, e in black if abs(a - x) < 20 or abs(e - x) < 20]
        s = [f"{a:.1f}-{e:.1f}" for a, e in silent if abs(a - x) < 20 or abs(e - x) < 20]
        print(f"{x:7.1f}  black {b}  silent {s}")


if __name__ == "__main__":
    main()
