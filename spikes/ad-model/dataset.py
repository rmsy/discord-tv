"""Load a recording's features and marked breaks as one row per second.

A truth file is JSON as ticket 384 wrote it:

    {"name": ..., "channel": "4.1", "ts": "/path/recording.ts",
     "breaks": [[start, end], ...],      seconds from the first picture
     "boundaries": [seconds, ...],       programme changes from the guide
     "unsure": [[start, end], ...]}      optional: left out of training

Its features are the folder named after the recording file (or "name").
"""
import json
import os

import numpy as np

CUES = 8


def overlap(intervals, seconds):
    """Share of each second [t, t+1) covered by the intervals."""
    out = np.zeros(seconds, np.float32)
    for a, b in intervals:
        lo, hi = max(int(np.floor(a)), 0), min(int(np.ceil(b)), seconds)
        for t in range(lo, hi):
            out[t] += max(0.0, min(b, t + 1) - max(a, t))
    return np.clip(out, 0, 1)


def cue_rows(cues, seconds, pic_fps=2):
    """Cheap measures per second, each roughly 0..1."""
    lv = cues["levels"][:seconds * 10].reshape(seconds, 10)
    mean = cues["mean"][:seconds * pic_fps].reshape(seconds, pic_fps)
    std = cues["std"][:seconds * pic_fps].reshape(seconds, pic_fps)
    black = overlap(cues["blacks"], seconds)
    return np.stack([
        black, (black > 0).astype(np.float32),
        (lv.min(1) + 120) / 120, (lv.mean(1) + 120) / 120, (lv.min(1) < -70).astype(np.float32),
        mean.mean(1) / 255, std.mean(1) / 128,
        (mean.min(1) < 24).astype(np.float32),
    ], axis=1).astype(np.float32)


def feature_folder(truth, feat_dir):
    stems = [truth["name"]]
    if truth.get("ts"):
        stems.insert(0, os.path.splitext(os.path.basename(truth["ts"]))[0])
    for stem in stems:
        if os.path.isdir(os.path.join(feat_dir, stem)):
            return os.path.join(feat_dir, stem)
    raise SystemExit(f"no features for {truth['name']} under {feat_dir} (tried {stems})")


def load(truth_path, feat_dir, pic, snd):
    tr = json.load(open(truth_path))
    folder = feature_folder(tr, feat_dir)
    p = np.load(os.path.join(folder, f"pic-{pic}.npy"), mmap_mode="r")
    s = np.load(os.path.join(folder, f"snd-{snd}.npy"), mmap_mode="r")
    cues = np.load(os.path.join(folder, "cues.npz"))
    seconds = min(len(p) // 2, len(s), len(cues["levels"]) // 10)
    frac = overlap(tr["breaks"], seconds)
    weight = ((frac < 0.02) | (frac > 0.98)).astype(np.float32)
    weight[overlap(tr.get("unsure", []), seconds) > 0] = 0
    return {
        "name": tr["name"], "channel": str(tr.get("channel", "")), "seconds": seconds,
        "pic": np.asarray(p[:seconds * 2], np.float32).reshape(seconds, -1),
        "snd": np.asarray(s[:seconds], np.float32),
        "cue": cue_rows(cues, seconds),
        "y": (frac >= 0.5).astype(np.float32), "w": weight,
        "breaks": [b for b in tr["breaks"] if b[0] < seconds],
        "unsure": [u for u in tr.get("unsure", []) if u[0] < seconds],
        "boundaries": tr.get("boundaries", []),
        "blacks": cues["blacks"], "levels": cues["levels"],
    }
