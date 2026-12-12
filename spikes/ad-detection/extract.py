"""Save what the detector sees from a recording, so thresholds can be tried
again without decoding the video each time.

    python extract.py <recording.ts> [out.npz]

Writes the four corners of every frame (5 per second), a 96x54 thumbnail,
a 160x90 picture once a second (for overview sheets with exact times),
the frame's mean and spread of brightness, the audio level every 0.2 s,
and the black stretches of the full-rate video.
The output holds pictures from a broadcast: keep it outside the repo.
"""
import sys
import time

import numpy as np

from frames import corners, frames


def main():
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else src.rsplit(".", 1)[0] + ".npz"
    cor, thumb, pics, mean, std, levels, blacks = [], [], [], [], [], [], []
    t0 = time.time()
    for f in frames(src):
        g = f.grey
        cor.append(corners(g))
        thumb.append(g.reshape(54, 5, 96, 5).mean(axis=(1, 3)).astype(np.uint8))
        if len(cor) % 5 == 1:
            pics.append(g.reshape(90, 3, 160, 3).mean(axis=(1, 3)).astype(np.uint8))
        mean.append(g.mean())
        std.append(g.std())
        levels.extend(f.levels)
        blacks.extend(f.blacks)
    np.savez(out, corners=np.array(cor), thumbs=np.array(thumb), pics=np.array(pics),
             mean=np.array(mean, np.float32), std=np.array(std, np.float32),
             levels=np.array(levels, np.float32).reshape(-1, 2),
             blacks=np.array(blacks, np.float64).reshape(-1, 2))
    print(f"{src}: {len(cor)} frames ({len(cor) / 5 / 60:.1f} min), "
          f"{len(levels)} audio levels, {len(blacks)} black stretches, "
          f"{time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
