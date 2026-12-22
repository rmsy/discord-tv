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
import re

import numpy as np

CUES = 8
# What "resembles" compares a second with, in seconds back.
REL_LAGS = (1, 2, 5, 10, 15, 30, 60)             # that one second
REL_MEANS = (5, 15, 30, 60)                      # the average of the last so many
REL_NEAR = ((6, 60), (60, 300), (60, 900))       # the closest matches between
REL = 2 * (len(REL_LAGS) + len(REL_MEANS) + len(REL_NEAR)) + 1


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


def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-6)


def resembles(rows):
    """How much each second resembles what came before it, never what comes
    after: 1 is the same, 0 is unrelated. A programme keeps coming back to
    its own places, faces and voices; a break is a run of short films that
    match neither the programme nor each other. Unlike the encoder rows
    themselves, these numbers cannot tell one programme from another, so a
    model cannot learn "this is that show" from them."""
    e = unit(np.asarray(rows, np.float32))
    n = len(e)
    cols = []
    for k in REL_LAGS:
        c = np.zeros(n, np.float32)
        c[k:] = (e[k:] * e[:-k]).sum(1)
        cols.append(c)
    run = np.concatenate([np.zeros((1, e.shape[1])), np.cumsum(e, 0, dtype=np.float64)])
    at = np.arange(n)
    for w in REL_MEANS:
        past = (run[at] - run[np.maximum(at - w, 0)]).astype(np.float32)
        cols.append((e * unit(past)).sum(1))
    sim = e @ e.T
    for near, far in REL_NEAR:
        c = np.zeros(n, np.float32)
        for t in range(near + 1, n):
            row = sim[t, max(t - far, 0):t - near]
            k = min(5, len(row))
            c[t] = np.partition(row, -k)[-k:].mean()
        cols.append(c)
    return np.stack(cols, 1)


def rel_rows(pic, snd):
    """`resembles` for the picture (the second's two pictures averaged) and
    for the sound, and how much past there is to compare with."""
    seconds = len(snd)
    history = np.minimum(np.arange(seconds), 900) / 900
    return np.concatenate([resembles(pic.reshape(seconds, 2, -1).mean(1)), resembles(snd),
                           history[:, None]], axis=1).astype(np.float32)


def feature_folder(truth, feat_dir):
    stems = [truth["name"]]
    if truth.get("ts"):
        stems.insert(0, os.path.splitext(os.path.basename(truth["ts"]))[0])
    for stem in stems:
        if os.path.isdir(os.path.join(feat_dir, stem)):
            return os.path.join(feat_dir, stem)
    raise SystemExit(f"no features for {truth['name']} under {feat_dir} (tried {stems})")


def read(truth):
    """A truth file's contents; a dict already read is passed through."""
    return truth if isinstance(truth, dict) else json.load(open(truth))


def group_key(by):
    """What a fold never splits: a channel, or the parts of one recording."""
    if by == "channel":
        return lambda r: r["channel"]
    return lambda r: re.sub(r"\.p\d+$", "", r["name"])


def marks(truth, feat_dir, seconds, cues=None):
    """What scoring needs of a recording, without its features."""
    tr = read(truth)
    if cues is None:
        cues = np.load(os.path.join(feature_folder(tr, feat_dir), "cues.npz"))
    return {"name": tr["name"], "channel": str(tr.get("channel", "")), "seconds": seconds,
            "breaks": [b for b in tr["breaks"] if b[0] < seconds],
            "unsure": [u for u in tr.get("unsure", []) if u[0] < seconds],
            "blacks": cues["blacks"]}


def load(truth, feat_dir, pic, snd):
    tr = read(truth)
    folder = feature_folder(tr, feat_dir)
    p = np.load(os.path.join(folder, f"pic-{pic}.npy"), mmap_mode="r")
    s = np.load(os.path.join(folder, f"snd-{snd}.npy"), mmap_mode="r")
    cues = np.load(os.path.join(folder, "cues.npz"))
    seconds = min(len(p) // 2, len(s), len(cues["levels"]) // 10)
    frac = overlap(tr["breaks"], seconds)
    weight = ((frac < 0.02) | (frac > 0.98)).astype(np.float32)
    weight[overlap(tr.get("unsure", []), seconds) > 0] = 0
    pic = np.asarray(p[:seconds * 2], np.float32).reshape(seconds, -1)
    snd = np.asarray(s[:seconds], np.float32)
    return {
        **marks(tr, feat_dir, seconds, cues),
        "pic": pic, "snd": snd, "cue": cue_rows(cues, seconds), "rel": rel_rows(pic, snd),
        "y": (frac >= 0.5).astype(np.float32), "w": weight,
    }
