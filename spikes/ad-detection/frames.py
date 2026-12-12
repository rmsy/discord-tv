"""Decode a transport stream into what the detector looks at.

One ffmpeg reads the input (a file, or a live URL) and writes, five times a
second, a 480x270 grey frame on stdout. On stderr it prints the RMS level of
the first audio track every 0.2 s, and every black stretch of the full-rate
video, however short (a cut to a break often has a single black frame,
which 5 frames a second would miss). `frames()` yields one `Frame` per video
frame with the audio levels heard up to that moment, so a consumer sees only
the past. It is shared by the live detector and by `extract.py`, which saves
the same frames to disk so thresholds can be tried again without decoding.
"""
import re
import subprocess
import threading
from dataclasses import dataclass

import numpy as np

W, H, FPS = 480, 270, 5
CH, CW = 68, 120            # corner size kept for logo learning
AUDIO_STEP = 0.2            # seconds per audio level


@dataclass
class Frame:
    t: float                 # media seconds from the start
    grey: np.ndarray         # H x W uint8
    levels: list             # [(t, rms dB)] heard since the previous frame
    blacks: list             # [(start, end)] black stretches that ended since the previous frame


def corners(grey):
    """The four corners, stacked: top left, top right, bottom left, bottom right."""
    return np.stack([grey[:CH, :CW], grey[:CH, -CW:], grey[-CH:, :CW], grey[-CH:, -CW:]])


def ffmpeg_cmd(src, realtime=False):
    cmd = ["ffmpeg", "-hide_banner", "-nostats", "-loglevel", "info"]
    if realtime:
        cmd += ["-re"]
    n = int(48000 * AUDIO_STEP)
    cmd += ["-i", src, "-filter_complex",
            f"[0:v:0]setpts=PTS-STARTPTS,blackdetect=d=0:pic_th=0.98:pix_th=0.1,"
            f"yadif=deint=interlaced,fps={FPS},"
            f"scale={W}:{H},format=gray[v];"
            f"[0:a:0]asetpts=PTS-STARTPTS,aresample=48000,asetnsamples=n={n}:p=0,"
            "astats=metadata=1:reset=1:measure_overall=RMS_level:measure_perchannel=none,"
            "ametadata=mode=print:key=lavfi.astats.Overall.RMS_level[a]",
            "-map", "[v]", "-f", "rawvideo", "pipe:1",
            "-map", "[a]", "-f", "null", "-"]
    return cmd


def frames(src, realtime=False):
    proc = subprocess.Popen(ffmpeg_cmd(src, realtime), stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE)
    levels, blacks, lock = [], [], threading.Lock()

    def read_stderr():
        pts = None
        for raw in proc.stderr:
            line = raw.decode(errors="replace")
            m = re.search(r"black_start:([\d.]+) black_end:([\d.]+)", line)
            if m:
                with lock:
                    blacks.append((float(m.group(1)), float(m.group(2))))
                continue
            m = re.search(r"pts_time:([\d.]+)", line)
            if m:
                pts = float(m.group(1))
                continue
            m = re.search(r"RMS_level=(-?[\d.]+|-inf)", line)
            if m and pts is not None:
                v = float(m.group(1)) if m.group(1) != "-inf" else -120.0
                with lock:
                    levels.append((pts, max(v, -120.0)))

    threading.Thread(target=read_stderr, daemon=True).start()
    size, n, taken, btaken = W * H, 0, 0, 0
    try:
        while True:
            buf = proc.stdout.read(size)
            if len(buf) < size:
                break
            t = n / FPS
            n += 1
            with lock:
                # Audio decoded up to the video frame's time; the pipe order
                # means audio may lag slightly, never lead.
                new = [lv for lv in levels[taken:] if lv[0] <= t + AUDIO_STEP]
                taken += len(new)
                newb = [b for b in blacks[btaken:] if b[1] <= t]
                btaken += len(newb)
            yield Frame(t, np.frombuffer(buf, np.uint8).reshape(H, W), new, newb)
    finally:
        proc.kill()
        proc.wait()
