"""Decode a recording into what the encoders read, on one clock.

Second 0 is the first picture, as in `spikes/ad-detection/frames.py`, so
break times marked for ticket 384 apply unchanged. The sound is moved onto
that clock: in a raw recording it starts 0.2 to 0.9 s before the picture
(issue 386), so `audio_lead()` measures the gap and the sound's head is cut
off (or padded with silence when it starts late).

Picture and sound are decoded by two ffmpeg processes, one after the other:
the picture pass is by far the slower, and neither holds a whole recording
in memory.
"""
import json
import re
import subprocess
import tempfile
import threading

import numpy as np

PIC_FPS = 2            # pictures a second handed to the picture encoder
PIC_SIZE = 256         # decoded square; each encoder resizes from this
AUDIO_RATE = 32000     # mono samples a second handed to the sound encoder
LEVEL_STEP = 0.1       # seconds per sound level in the cues


def audio_lead(src):
    """Seconds the first sound comes before the first picture (may be < 0)."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,start_time",
         "-of", "json", src], capture_output=True, text=True, check=True).stdout
    start = {}
    for s in json.loads(out)["streams"]:
        kind = s.get("codec_type")
        if kind in ("video", "audio") and kind not in start:
            try:
                start[kind] = float(s.get("start_time", 0))
            except ValueError:      # "N/A"
                start[kind] = 0.0
    if "video" not in start or "audio" not in start:
        raise SystemExit(f"{src}: needs a picture and a sound track")
    return start["video"] - start["audio"]


def audio_chain(lead, rate):
    """The first sound track on the picture's clock, gaps filled with silence."""
    return (f"asetpts=PTS-STARTPTS-({lead:.6f})/TB,"
            f"aresample={rate}:async=1:first_pts=0")


def pictures(src, blacks, batch=64):
    """Yield (first index, uint8 [n, PIC_SIZE, PIC_SIZE, 3]) batches, PIC_FPS a
    second: picture i is the frame nearest the middle of the half second
    that starts at i / PIC_FPS. Every black stretch of the
    full-rate video, however short, is added to `blacks` as (start, end)
    seconds; the list is complete once the last batch has been taken."""
    cmd = ["ffmpeg", "-hide_banner", "-nostats", "-loglevel", "info", "-i", src,
           "-map", "0:v:0", "-vf",
           "setpts=PTS-STARTPTS,blackdetect=d=0:pic_th=0.98:pix_th=0.1,"
           f"yadif=deint=interlaced,fps={PIC_FPS},"
           f"scale={PIC_SIZE}:{PIC_SIZE}:flags=bicubic",
           "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    tail = []

    def read_stderr():
        for raw in proc.stderr:
            line = raw.decode(errors="replace")
            m = re.search(r"black_start:([\d.]+) black_end:([\d.]+)", line)
            if m:
                blacks.append((float(m.group(1)), float(m.group(2))))
            tail.append(line)
            del tail[:-20]

    reader = threading.Thread(target=read_stderr, daemon=True)
    reader.start()
    size, first = PIC_SIZE * PIC_SIZE * 3, 0
    try:
        while True:
            buf = proc.stdout.read(size * batch)
            n = len(buf) // size
            if n:
                yield first, np.frombuffer(buf[:n * size], np.uint8).reshape(
                    n, PIC_SIZE, PIC_SIZE, 3).copy()
                first += n
            if len(buf) < size * batch:
                break
        code = proc.wait()
        reader.join(timeout=5)
        if code != 0 or first == 0:
            raise SystemExit(f"ffmpeg could not decode the picture of {src}:\n"
                             + "".join(tail))
    finally:
        proc.kill()
        proc.wait()


def sound(src, lead, seconds=60):
    """Yield (first second, float32 [n * AUDIO_RATE]) pieces of mono sound in
    -1..1, each a whole number of seconds long (the last is padded)."""
    cmd = ["ffmpeg", "-v", "error", "-i", src, "-map", "0:a:0",
           "-af", audio_chain(lead, AUDIO_RATE), "-ac", "1",
           "-f", "s16le", "pipe:1"]
    # Errors go to a file: a pipe nobody reads fills up on a damaged
    # recording and ffmpeg then waits for ever.
    errors = tempfile.TemporaryFile()
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=errors)
    size, first = AUDIO_RATE * 2, 0
    try:
        while True:
            buf = proc.stdout.read(size * seconds)
            n = -(-len(buf) // size)            # seconds, rounded up
            if n:
                pcm = np.zeros(n * AUDIO_RATE, np.float32)
                got = np.frombuffer(buf[:len(buf) // 2 * 2], np.int16)
                pcm[:len(got)] = got / 32768.0
                yield first, pcm
                first += n
            if len(buf) < size * seconds:
                break
        if proc.wait() != 0 or first == 0:
            errors.seek(0)
            raise SystemExit(f"ffmpeg could not decode the sound of {src}:\n"
                             + errors.read().decode(errors="replace")[-2000:])
    finally:
        proc.kill()
        proc.wait()
        errors.close()


def levels(pcm):
    """RMS level in dB of each LEVEL_STEP of sound, floor -120."""
    n = int(AUDIO_RATE * LEVEL_STEP)
    x = pcm[:len(pcm) // n * n].reshape(-1, n)
    rms = np.sqrt((x * x).mean(axis=1))
    return (20 * np.log10(np.maximum(rms, 1e-6))).astype(np.float32)
