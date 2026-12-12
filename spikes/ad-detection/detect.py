"""Live-style ad break detector: station logo gone, together with a black
frame or a moment of silence.

Causal: every decision uses only frames and audio already seen. The same
`Detector` runs live on a stream (`detect.py live <url-or-file>`) and on
what `extract.py` saved (`detect.py replay <file.npz>`), so thresholds can
be tried quickly and the live run must give the same decisions.

The logo is learned continuously, with no per-channel settings. In each
corner the detector keeps a running average of the brightness gradient:
moving pictures average out, while a logo, even a see-through one, leaves
its outline. A frame's logo score in a corner is how much of that outline
the frame carries (about 1 with the logo, about 0 without). A corner counts
as holding the logo once its score has stayed high while the show played.
Learning pauses while a break is muted, so the logo survives a long break.
"""
import json
import sys
import time
from collections import deque

import numpy as np

FPS = 5

DEFAULTS = dict(
    learn_half_s=60.0,   # half-life of the gradient average
    grad_min=3.0,        # least averaged gradient for a logo pixel
    steady=0.8,          # ... and at least this share of the pixel's mean gradient size
    min_px=20,           # fewest logo pixels in a corner to trust it
    line_share=0.6,      # a row or column this full is a picture edge, not a logo
    warm_s=120.0,        # least time watched before the logo is trusted
    rel_half_s=300.0,    # half-life of each corner's average score while the show plays
    rel_in=0.6,          # a corner whose average score reaches this holds the logo ...
    rel_out=0.5,         # ... until its average falls below this
    rel_warm_s=90.0,      # least time a corner's score is averaged before it counts
    smooth_s=1.0,        # logo score averaged over this long
    off=0.3,             # logo score below this: logo gone
    on=0.5,              # logo score above this: logo back
    absent_s=3.0,        # logo gone this long, with a cue, starts a break
    seen_before_s=3.0,   # ... if the logo was clearly seen within this long before it went
    cue_before_s=2.0,    # a cue may come this long before the logo went
    cue_after_s=1.0,     # ... or this long after
    present_s=1.0,       # logo back this long ends the break ...
    back_to_black_s=8.0, # ... from the end of a black frame at most this long before
    black_mean=24.0,     # frame darker than this on average ...
    black_std=10.0,      # ... and this flat is black
    silent_db=-70.0,     # audio below this is silence
    silent_s=0.4,        # ... for at least this long
    edge_before_s=180.0, # no break starts this long before a programme change in the guide ...
    edge_after_s=180.0,  # ... or this long after it, and a break running at the change ends there
    max_ad_s=300.0,      # unmute anyway after this long, then learn the logo afresh
)


def gradients(corners):
    """Horizontal and vertical brightness steps, shape (4, 2, h, w)."""
    c = corners.astype(np.float32)
    g = np.zeros((c.shape[0], 2) + c.shape[1:], np.float32)
    g[:, 0, :, 1:] = np.diff(c, axis=2)
    g[:, 1, 1:, :] = np.diff(c, axis=1)
    return g


class Detector:
    def __init__(self, boundaries=(), **params):
        self.p = dict(DEFAULTS, **params)
        self.boundaries = sorted(boundaries)  # programme changes in the guide, stream time
        p = self.p
        self.alpha = 1 - 0.5 ** (1 / (p["learn_half_s"] * FPS))
        self.rel_alpha = 1 - 0.5 ** (1 / (p["rel_half_s"] * FPS))
        self.G = None             # running average gradient per corner
        self.A = None             # running average gradient size
        self.n_learned = 0
        self.masks = [None] * 4   # logo pixels per corner, refreshed each second
        self.rel = np.zeros(4)    # running average score per corner (bias-corrected below)
        self.n_rel = 0
        self.held = [False] * 4   # corners that hold the logo now
        self.scores = deque(maxlen=max(1, int(p["smooth_s"] * FPS)))
        self.last_seen = None     # last time a learned corner's logo score was at least `on`
        self.in_ad = False
        self.armed = True         # False after a forced unmute until the logo returns
        self.absent_since = None
        self.present_since = None
        self.ad_since = None
        self.cues = deque(maxlen=200)   # (time, is black) of black frames and silences
        self.black_ends = deque(maxlen=50)
        self.silent_since = None
        self.decisions = []
        self.trace = []           # (t, score or nan, bit set of logo corners, in_ad)

    # -- keeping the logo between tunes ----------------------------------
    LEARNED = ("G", "A", "n_learned", "masks", "rel", "n_rel", "held")

    def learned(self):
        """What was learned about this channel's logo, to start from next time."""
        return {k: (v.copy() if hasattr(v, "copy") else v)
                for k, v in ((k, getattr(self, k)) for k in self.LEARNED)}

    def forget(self):
        """Start learning the logo afresh: what was learned is wrong, or the
        programme changed its logo."""
        self.G = self.A = None
        self.n_learned = self.n_rel = 0
        self.masks = [None] * 4
        self.rel = np.zeros(4)
        self.held = [False] * 4
        self.last_seen = None

    def start_from(self, learned):
        for k, v in learned.items():
            setattr(self, k, v.copy() if hasattr(v, "copy") else v)

    # -- inputs ---------------------------------------------------------
    def audio(self, t, db):
        p = self.p
        if db < p["silent_db"]:
            if self.silent_since is None:
                self.silent_since = t
            if t - self.silent_since >= p["silent_s"] - 1e-6:
                self.cues.append((self.silent_since, False))
        else:
            self.silent_since = None

    def black(self, start, end=None):
        """A black stretch of the full-rate video, from start to end."""
        self.cues.append((start, True))
        self.black_ends.append(start if end is None else end)

    def frame(self, t, corners, mean, std):
        p = self.p
        if mean < p["black_mean"] and std < p["black_std"]:
            self.cues.append((t, True))
            self.black_ends.append(t + 1 / FPS)
        g = gradients(corners)
        per = self._per_corner(g)
        used = [i for i in range(4) if self.held[i] and self.masks[i] is not None]
        score = min(1.5, max(per[i] for i in used)) if used else None
        if score is not None and score >= p["on"]:
            self.last_seen = t
        if not self.in_ad:               # learn only from the show
            self._learn(g, per)
        self._step(t, score)
        self.trace.append((t, score if score is not None else np.nan,
                           sum(1 << i for i in used), self.in_ad))

    # -- logo -----------------------------------------------------------
    def _per_corner(self, g):
        """Each corner's logo score: the frame's gradient projected on the
        learned outline, 1 when the outline is all there."""
        out = [np.nan] * 4
        if self.G is None:
            return out
        scale = 1 - (1 - self.alpha) ** self.n_learned
        for i, m in enumerate(self.masks):
            if m is None:
                continue
            G = self.G[i][:, m] / scale
            out[i] = float((g[i][:, m] * G).sum() / (G * G).sum())
        return out

    def _learn(self, g, per):
        p = self.p
        if self.G is None:
            self.G = np.zeros_like(g)
            self.A = np.zeros(g.shape[:1] + g.shape[2:], np.float32)
        self.G += self.alpha * (g - self.G)
        self.A += self.alpha * (np.hypot(g[:, 0], g[:, 1]) - self.A)
        self.n_learned += 1
        if any(m is not None for m in self.masks):
            x = np.clip(np.nan_to_num(np.array(per), nan=0.0), 0, 1)
            self.rel += self.rel_alpha * (x - self.rel)
            self.n_rel += 1
            if self.n_rel >= p["rel_warm_s"] * FPS:
                rel = self.rel / (1 - (1 - self.rel_alpha) ** self.n_rel)
                for i in range(4):
                    self.held[i] = rel[i] >= (p["rel_out"] if self.held[i] else p["rel_in"])
        if self.n_learned % FPS:          # refresh the masks once a second
            return
        if self.n_learned < p["warm_s"] * FPS:
            return
        scale = 1 - (1 - self.alpha) ** self.n_learned
        self.masks = self._masks_from(self.G / scale, self.A / scale)

    def _masks_from(self, G, A):
        p = self.p
        mag = np.hypot(G[:, 0], G[:, 1])
        out = []
        for i in range(len(G)):
            m = (mag[i] > p["grad_min"]) & (mag[i] > p["steady"] * A[i])
            h, w = m.shape
            m[m.sum(axis=1) > p["line_share"] * w, :] = False
            m[:, m.sum(axis=0) > p["line_share"] * h] = False
            # A frame or picture edge runs along the corner's outer border.
            m[[0, 1, -2, -1], :] = False
            m[:, [0, 1, -2, -1]] = False
            out.append(m if m.sum() >= p["min_px"] else None)
        return out

    # -- decisions ------------------------------------------------------
    def _cue_near(self, start, now):
        p = self.p
        lo, hi = start - p["cue_before_s"], min(now, start + p["cue_after_s"])
        near = [(c, black) for c, black in self.cues if lo <= c <= hi]
        # Sound often fades out just before the black frame that starts a
        # break: when there is a black frame, the break starts there.
        blacks = [c for c, black in near if black]
        if blacks:
            return min(blacks), True
        return (min(c for c, _ in near), False) if near else (None, False)

    def _step(self, t, score):
        p = self.p
        if score is None:
            self.scores.clear()
            self.absent_since = self.present_since = None
            if self.in_ad and t - self.ad_since >= p["max_ad_s"]:
                self._unmute(t, t, forced=True)
            return
        self.scores.append(score)
        s = sum(self.scores) / len(self.scores)
        if not self.in_ad:
            if s >= p["on"]:
                self.armed = True
            if s > p["off"] or not self.armed:
                self.absent_since = None
                return
            if self.absent_since is None:
                # Date the logo's going back to the first frame it was weak.
                self.absent_since = self._run_start(t, lambda x: x <= p["off"])
            if t - self.absent_since >= p["absent_s"] - 1e-6 and not self._near_change(t):
                cue, black = self._cue_near(self.absent_since, t)
                seen = (self.last_seen is not None
                        and self.last_seen >= self.absent_since - p["seen_before_s"])
                if cue is not None and seen:
                    # The logo often fades out just before the black frame.
                    start = cue if black else min(cue, self.absent_since)
                    self.in_ad, self.ad_since, self.present_since = True, start, None
                    self.decisions.append(("MUTE", start, t))
        else:
            if t - self.ad_since >= p["max_ad_s"]:
                self._unmute(t, t, forced=True)
                return
            change = next((b for b in self.boundaries if self.ad_since < b <= t), None)
            if change is not None:
                # The new programme may carry another logo: do not wait for it.
                self._unmute(change, t)
                return
            if s < p["on"]:
                self.present_since = None
                return
            if self.present_since is None:
                self.present_since = self._run_start(t, lambda x: x >= p["on"])
            if t - self.present_since >= p["present_s"] - 1e-6:
                # A break usually ends on a black frame: the show is back
                # from the end of it, if the logo came back soon after.
                ends = [b for b in self.black_ends
                        if self.present_since - p["back_to_black_s"] <= b <= self.present_since]
                self._unmute(min([self.present_since] + ends), t)

    def _run_start(self, t, keep):
        """When the run of recent scores that `keep` holds for began."""
        back = 0
        for x in reversed(self.scores):
            if not keep(x):
                break
            back += 1
        return t - max(back - 1, 0) / FPS

    def _near_change(self, t):
        p = self.p
        return any(b - p["edge_before_s"] <= t <= b + p["edge_after_s"] for b in self.boundaries)

    def _unmute(self, applies, t, forced=False):
        self.in_ad, self.absent_since, self.present_since = False, None, None
        if forced:
            self.armed = False
            self.forget()
        self.decisions.append(("UNMUTE", applies, t))


def first_logo(det, t0=0.0):
    """Seconds from t0 to the first frame scored against a trusted logo."""
    return next((round(t - t0, 1) for t, _, used, _ in det.trace if used), None)


def replay(npz, learned=None, start_s=0.0, end_s=None, boundaries=(), **params):
    """Run the detector over a saved recording, from start_s to end_s, as if
    tuned at start_s (times stay those of the recording)."""
    d = np.load(npz)
    # Read each array once: an npz member is decompressed on every access.
    corners, mean, std, levels = d["corners"], d["mean"], d["std"], d["levels"]
    blacks = d["blacks"] if "blacks" in d else np.zeros((0, 2))
    det = Detector(boundaries, **params)
    if learned is not None:
        det.start_from(learned)
    first = int(round(start_s * FPS))
    last = len(mean) if end_s is None else min(len(mean), int(round(end_s * FPS)))
    li = int(np.searchsorted(levels[:, 0], first / FPS - 1e-9)) if len(levels) else 0
    bi = int(np.searchsorted(blacks[:, 0], first / FPS - 1e-9)) if len(blacks) else 0
    for n in range(first, last):
        t = n / FPS
        while li < len(levels) and levels[li, 0] <= t:
            det.audio(float(levels[li, 0]), float(levels[li, 1]))
            li += 1
        # A black stretch is known once it has ended.
        while bi < len(blacks) and blacks[bi, 1] <= t:
            det.black(float(blacks[bi, 0]), float(blacks[bi, 1]))
            bi += 1
        det.frame(t, corners[n], float(mean[n]), float(std[n]))
    return det, last / FPS


def live(src, realtime=True, **params):
    from frames import corners, frames
    det = Detector(**params)
    cpu0, wall0, t, printed = time.process_time(), time.time(), 0.0, 0
    for f in frames(src, realtime=realtime):
        for lt, db in f.levels:
            det.audio(lt, db)
        for start, end in f.blacks:
            det.black(start, end)
        g = f.grey
        det.frame(f.t, corners(g), float(g.mean()), float(g.std()))
        t = f.t
        for k, a, at in det.decisions[printed:]:
            print(f"{k:6} applies from {a:7.1f}s, decided at {at:7.1f}s (lag {at - a:.1f}s)",
                  flush=True)
        printed = len(det.decisions)
    return det, t, time.process_time() - cpu0, time.time() - wall0


def main():
    mode, src = sys.argv[1], sys.argv[2]
    params = {}
    for a in sys.argv[3:]:
        if "=" in a:
            k, v = a.split("=", 1)
            params[k] = float(v)
    if mode == "replay":
        det, dur = replay(src, **params)
        print(json.dumps({"duration": dur, "decisions": det.decisions}))
    else:
        det, dur, cpu, wall = live(src, realtime="--fast" not in sys.argv, **params)
        print(json.dumps({"duration": dur, "decisions": det.decisions,
                          "detector_cpu_s": cpu, "wall_s": wall}))


if __name__ == "__main__":
    main()
