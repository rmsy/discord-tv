"""Make a made-up recording with known breaks, to test the plumbing.

    python synth.py <out-dir> [count] [minutes]

Writes <out-dir>/rec/synth-N.ts and <out-dir>/truth/synth-N.json. "Shows"
are one test pattern with a low hum, "ads" are other patterns with higher
tones, and half a second of black and silence separates each from the next.
The sound starts 0.6 s before the picture, as it does in a real recording,
so a wrong clock shows up as silences that miss their black frames.

Nothing here is a broadcast, but keep the output outside the repo anyway.
"""
import json
import os
import random
import subprocess
import sys

LEAD = 0.6
SHOW = "testsrc2=s=640x360:r=30"
ADS = ["mandelbrot=s=640x360:r=30", "smptebars=s=640x360:r=30", "rgbtestsrc=s=640x360:r=30",
       "life=s=640x360:r=30:mold=10:ratio=0.2", "yuvtestsrc=s=640x360:r=30"]


def make(out, index, minutes):
    rng = random.Random(index)
    parts, breaks, t = [], [], 0.0     # (kind, pattern, tone Hz, seconds)
    while t < minutes * 60:
        d = rng.uniform(40, 110)
        parts.append(("show", SHOW, 220, d))
        t += d + 0.5
        parts.append(("black", "color=black:s=640x360:r=30", 0, 0.5))
        start = t - 0.5
        for _ in range(rng.randint(2, 4)):
            d = rng.choice([10, 15, 20, 30])
            parts.append(("ad", rng.choice(ADS), rng.choice([700, 900, 1300, 1700]), d))
            t += d + 0.5
            parts.append(("black", "color=black:s=640x360:r=30", 0, 0.5))
        breaks.append([round(start - LEAD, 2), round(t - LEAD, 2)])
    parts.append(("show", SHOW, 220, 45.0))

    cmd, chain = ["ffmpeg", "-v", "error", "-y"], ""
    for i, (kind, pattern, tone, d) in enumerate(parts):
        snd = f"anullsrc=r=48000:cl=stereo" if kind == "black" else f"sine=f={tone}:r=48000"
        cmd += ["-f", "lavfi", "-t", f"{d}", "-i", pattern, "-f", "lavfi", "-t", f"{d}", "-i", snd]
        chain += f"[{2 * i}:v]format=yuv420p[v{i}];[{2 * i + 1}:a]aformat=channel_layouts=stereo[a{i}];"
    chain += "".join(f"[v{i}][a{i}]" for i in range(len(parts)))
    chain += (f"concat=n={len(parts)}:v=1:a=1[vc][a];"
              f"[vc]trim=start={LEAD},interlace[v]")      # the picture starts late
    os.makedirs(os.path.join(out, "rec"), exist_ok=True)
    os.makedirs(os.path.join(out, "truth"), exist_ok=True)
    ts = os.path.abspath(os.path.join(out, "rec", f"synth-{index}.ts"))
    cmd += ["-filter_complex", chain, "-map", "[v]", "-map", "[a]",
            "-c:v", "mpeg2video", "-b:v", "1500k", "-flags", "+ilme+ildct",
            "-c:a", "ac3", "-b:a", "128k", "-f", "mpegts", ts]
    subprocess.run(cmd, check=True)
    json.dump({"name": f"synth-{index}", "channel": "0.0", "ts": ts, "breaks": breaks},
              open(os.path.join(out, "truth", f"synth-{index}.json"), "w"), indent=1)
    print(ts, f"{t / 60:.1f} min, {len(breaks)} breaks")


def main():
    out = sys.argv[1]
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 5
    minutes = float(sys.argv[3]) if len(sys.argv) > 3 else 8
    for i in range(count):
        make(out, i, minutes)


if __name__ == "__main__":
    main()
