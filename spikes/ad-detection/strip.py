"""Every saved thumbnail (5 a second, 96x54, shown at 192x108) between two
times, ten to a row, for placing a break edge to the frame on the same
timeline as the detector.

    python strip.py <file.npz> <out.jpg> <from s> <to s>

Row r, column c is the frame at from + (10r + c) / 5 seconds.
"""
import subprocess
import sys

import numpy as np


def main():
    d = np.load(sys.argv[1])
    a, b = int(float(sys.argv[3]) * 5), int(float(sys.argv[4]) * 5)
    th = [np.kron(x, np.ones((2, 2), np.uint8)) for x in d["thumbs"][a:b]]
    for x in th:
        x[-1, :] = x[:, -1] = 255
    th += [np.full((108, 192), 255, np.uint8)] * (-len(th) % 10)
    img = np.vstack([np.hstack(th[r:r + 10]) for r in range(0, len(th), 10)])
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray",
                    "-s", f"{img.shape[1]}x{img.shape[0]}", "-i", "-", sys.argv[2]],
                   input=img.tobytes(), check=True)


if __name__ == "__main__":
    main()
