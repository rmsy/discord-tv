#!/usr/bin/env python3
"""Record channels from the HDHomeRun as small copies, without ever storing
the raw broadcast, and give tuners back the moment viewers need them.

    python3 record.py [--minutes 180] [--max 2] [--keep-free-gb 10] <channel>...

Each channel is one ffmpeg that reads `/auto/v<channel>` and writes a 360p
H.264 copy with stereo sound, about 0.3 GB an hour, to $AD_DATA/small/
<day>-<time>-<channel>.mkv, with the UTC start beside it in `.start`. The
encoders read 256 pixel pictures and marking by eye needs no more, so the
5 to 8 GB an hour of the raw stream is never written.

Viewers come first:
- a channel starts only if a tuner stays free afterwards, and never more
  than --max at once;
- every 5 s it reads the device's tuner status, and if no tuner is free it
  stops its newest recording, so the next viewer always finds one. That
  channel is taken up again, as a new part, only after 5 minutes;
- ffmpeg runs at low priority and encodes on the CPU, leaving the hardware
  encoder to the live app.

It also stops when the disk has less than --keep-free-gb free, or when the
device's status cannot be read for half a minute. A stream that drops is
taken up again as a new part (`.p2.mkv`), if a tuner is spare.

On macOS, run it from something that stays open. A process started by a
Claude Code session loses the home network when that session stops (macOS
Local Network privacy judges it by the session that started it), and the
first recording ended that way after 63 minutes.
Needs only Python's standard library and ffmpeg. Never writes in the repo.
"""
import argparse
import json
import os
import shutil
import signal
import subprocess
import time
import urllib.request

HOST = os.environ.get("HDHR_HOST", "hdhomerun.local")
REST_S = float(os.environ.get("AD_REST_S", 300))   # how long a given-back channel rests


def data_dir():
    return os.environ.get("AD_DATA") or os.path.expanduser("~/Developer/discord-tv-ad-model/data")


def free_tuners():
    with urllib.request.urlopen(f"http://{HOST}/status.json", timeout=5) as r:
        return sum(1 for t in json.load(r) if len(t) == 1)


def say(log, text):
    line = f"{time.strftime('%F %T')} {text}"
    print(line, flush=True)
    with open(log, "a") as f:
        f.write(line + "\n")


def start(channel, path):
    with open(path + ".start", "w") as f:
        f.write(time.strftime("%Y-%m-%dT%H:%M:%SZ\n", time.gmtime()))
    cmd = ["nice", "-n", "10", "ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "warning",
           "-i", f"http://{HOST}:5004/auto/v{channel}",
           "-map", "0:v:0", "-map", "0:a:0",
           "-vf", "yadif=deint=interlaced,fps=30000/1001,scale=640:360",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-g", "60",
           "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-ar", "48000",
           "-f", "matroska", path]
    return subprocess.Popen(cmd, stderr=open(path + ".log", "w"))


def stop(proc):
    if proc.poll() is None:
        proc.send_signal(signal.SIGINT)          # lets ffmpeg close the file
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()


def interrupt(*_):
    raise KeyboardInterrupt


def main():
    # A plain kill must stop the ffmpegs too: left alone they would hold
    # tuners with nobody watching for viewers. SIGINT is set as well because
    # a shell starts background jobs with it ignored.
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, interrupt)
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--minutes", type=float, default=180)
    ap.add_argument("--max", type=int, default=2)
    ap.add_argument("--keep-free-gb", type=float, default=10)
    ap.add_argument("channels", nargs="+")
    a = ap.parse_args()
    out = os.path.join(data_dir(), "small")
    repo = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
    if os.path.realpath(out).startswith(repo + os.sep):
        raise SystemExit("refusing to record inside the repo")
    os.makedirs(out, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M")
    log = os.path.join(out, f"{stamp}.log")
    end = time.time() + a.minutes * 60
    waiting = list(a.channels)       # channels not recording now
    running = []                     # [channel, part, process], oldest first
    parts = {c: 0 for c in a.channels}
    given_up = set()                 # channels that dropped too often
    rest_until = {}                  # channel: when it may record again
    unreadable = 0                   # status reads failed in a row

    def begin(channel):
        parts[channel] += 1
        name = f"{stamp}-{channel}" + (f".p{parts[channel]}" if parts[channel] > 1 else "")
        path = os.path.join(out, name + ".mkv")
        running.append([channel, parts[channel], start(channel, path)])
        say(log, f"start {channel} -> {path}")

    try:
        while time.time() < end and (running or set(waiting) - given_up):
            try:
                free = free_tuners()
                unreadable = 0
            except Exception as error:               # the device did not answer
                # Blind to what viewers need while this lasts, so only a
                # short dropout is waited out: six tries, 5 s apart.
                unreadable += 1
                say(log, f"tuner status unreadable ({error}), try {unreadable} of 6")
                if unreadable >= 6:
                    say(log, "stopping everything")
                    break
                time.sleep(5)
                continue
            if shutil.disk_usage(out).free < a.keep_free_gb * 1e9:
                say(log, f"under {a.keep_free_gb} GB free: stopping everything")
                break
            for item in list(running):
                if item[2].poll() is not None:        # the stream dropped
                    running.remove(item)
                    say(log, f"{item[0]} stopped by itself (exit {item[2].returncode})")
                    if parts[item[0]] >= 20:
                        given_up.add(item[0])
                        say(log, f"{item[0]} dropped 20 times: giving it up")
                    else:
                        waiting.insert(0, item[0])
            ready = [c for c in waiting
                     if c not in given_up and rest_until.get(c, 0) <= time.time()]
            if free == 0 and running:
                channel, _, proc = running.pop()      # newest first
                stop(proc)
                waiting.append(channel)
                rest_until[channel] = time.time() + REST_S
                say(log, f"no tuner free: gave {channel}'s back to viewers for {REST_S / 60:.0f} minutes")
            elif ready and len(running) < a.max and free >= 2:
                waiting.remove(ready[0])
                begin(ready[0])
                time.sleep(3)                         # let the device show the tuner as taken
                continue
            time.sleep(5)
    except KeyboardInterrupt:
        say(log, "interrupted")
    finally:
        # A second signal must not cut this short and leave a tuner held.
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            signal.signal(sig, signal.SIG_IGN)
        for _, _, proc in running:               # all asked first, then waited for
            if proc.poll() is None:
                proc.send_signal(signal.SIGINT)
        for _, _, proc in running:
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
        say(log, "done")
        for f in sorted(os.listdir(out)):
            if f.startswith(stamp) and f.endswith(".mkv"):
                say(log, f"  {f}  {os.path.getsize(os.path.join(out, f)) / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
