"""Overview sheets from what extract.py saved, with exact times: one grey
160x90 picture every 10 s, ten to a row and nine rows, so sheet k covers
k*900 s to (k+1)*900 s, read left to right. A white tick on the left edge
of a picture marks a black frame within the 10 s it stands for.

    python overview.py <file.npz> <out-dir>

The sheets show a broadcast: write them outside the repo.
"""
import os
import subprocess
import sys

import numpy as np

from detect import DEFAULTS


def main():
    d = np.load(sys.argv[1])
    out = sys.argv[2]
    os.makedirs(out, exist_ok=True)
    pics = d["pics"]
    black = (d["mean"] < DEFAULTS["black_mean"]) & (d["std"] < DEFAULTS["black_std"])
    tiles = []
    for k in range(0, len(pics), 10):
        p = pics[k].copy()
        if black[k * 5:(k + 10) * 5].any():
            p[:, :4] = 255
        p[-1, :] = p[:, -1] = 255
        tiles.append(p)
    per = 90
    for s in range(0, len(tiles), per):
        page = tiles[s:s + per]
        page += [np.full((90, 160), 255, np.uint8)] * (per - len(page))
        rows = [np.hstack(page[r * 10:(r + 1) * 10]) for r in range(9)]
        img = np.vstack(rows)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray",
                        "-s", f"{img.shape[1]}x{img.shape[0]}", "-i", "-",
                        os.path.join(out, f"ov-{s // per:02d}.jpg")],
                       input=img.tobytes(), check=True)


if __name__ == "__main__":
    main()
