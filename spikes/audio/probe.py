#!/usr/bin/env python3
"""Probe the audio streams of every regular channel, one tuner at a time.

    python3 spikes/audio/probe.py [--only 5.1,8.8] [--skip 8.1] [--seconds 5]

For each channel it holds one tuner for a few seconds, keeps the bytes in a
temporary file outside the repo, reads them two ways and deletes them:

  - ffprobe, for what ffmpeg will see (codec, channels, language, dispositions)
  - the PMT itself, for what the broadcaster declared (ISO 639 audio_type and
    the ATSC AC-3 descriptor's bsmod, which is where "descriptive" is marked)

Only the resulting table is written, to spikes/audio/probe-results.json.
Throwaway code for ticket 3.
"""

import argparse
import json
import os
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

DEVICE = os.environ.get("HDHR_HOST", "hdhomerun.local")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "probe-results.json")

STREAM_TYPES = {
    0x02: "MPEG-2 video",
    0x1B: "H.264",
    0x24: "HEVC",
    0x03: "MPEG-1 audio",
    0x04: "MPEG-2 audio",
    0x0F: "AAC (ADTS)",
    0x11: "AAC (LATM)",
    0x81: "AC-3",
    0x87: "E-AC-3",
    0x06: "private data",
    0x86: "SCTE-35",
}
AUDIO_TYPES = {0x81, 0x87, 0x03, 0x04, 0x0F, 0x11}
# ISO 13818-1 table 2-53.
ISO_AUDIO_TYPE = {0: "undefined", 1: "clean effects", 2: "hearing impaired", 3: "visual impaired commentary"}
# ATSC A/52 table 5.7.
BSMOD = {
    0: "complete main",
    1: "music and effects",
    2: "visually impaired",
    3: "hearing impaired",
    4: "dialogue",
    5: "commentary",
    6: "emergency",
    7: "voice over / karaoke",
}


def regular_channels():
    """The lineup as friends see it: no ATSC 3.0, no unnamed channels (D7, D26)."""
    with urllib.request.urlopen(f"http://{DEVICE}/lineup.json?tuning", timeout=10) as r:
        lineup = json.load(r)
    return [
        c
        for c in lineup
        if c.get("Modulation") != "atsc3" and c.get("GuideName") != "Unknown" and not c.get("DRM")
    ]


def capture(number, seconds, path):
    """Hold one tuner: wait for the device's answer, then keep `seconds` of the stream.

    The wait is separate from the capture because a channel with no signal is
    answered only after 10 seconds. Returns the status and the device's error.
    """
    try:
        r = urllib.request.urlopen(f"http://{DEVICE}:5004/auto/v{number}", timeout=15)
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("X-HDHomeRun-Error") or f"HTTP {e.code}"
    except OSError as e:  # unreachable, refused, or no answer in time
        return None, f"connection: {e}"
    with r, open(path, "wb") as f:
        end = time.monotonic() + seconds
        try:
            while time.monotonic() < end:
                chunk = r.read(65536)
                if not chunk:
                    break
                f.write(chunk)
        except OSError:
            pass  # the stream stalled; what arrived is still read
    return r.status, None


def payloads(data, pid):
    """Yield (payload_unit_start, payload) for each packet on `pid` that has a payload."""
    for off in range(0, len(data) - 187, 188):
        p = data[off : off + 188]
        if p[0] != 0x47 or ((p[1] & 0x1F) << 8 | p[2]) != pid:
            continue
        afc = (p[3] >> 4) & 3
        i = 4 + (1 + p[4] if afc & 2 else 0)
        if afc & 1 and i < 188:
            yield bool(p[1] & 0x40), p[i:]


def sections(data, pid):
    """Yield complete PSI sections carried on `pid`."""
    buf = None
    for pusi, payload in payloads(data, pid):
        if pusi:
            buf = bytearray(payload[1 + payload[0] :])
        elif buf is not None:
            buf += payload
        if buf is not None and len(buf) >= 3:
            length = 3 + ((buf[1] & 0x0F) << 8 | buf[2])
            if len(buf) >= length:
                yield bytes(buf[:length])
                buf = None


def descriptors(b):
    i = 0
    while i + 2 <= len(b):
        tag, length = b[i], b[i + 1]
        yield tag, b[i + 2 : i + 2 + length]
        i += 2 + length


def ac3_descriptor(d):
    """ATSC A/52 annex A, AC-3 audio_stream_descriptor (tag 0x81)."""
    out = {}
    if len(d) < 3:
        return out
    out["bsid"] = d[0] & 0x1F
    out["surround_mode"] = d[1] & 3
    out["bsmod"] = d[2] >> 5
    out["bsmod_name"] = BSMOD[out["bsmod"]]
    out["num_channels_code"] = (d[2] >> 1) & 0x0F
    out["full_svc"] = d[2] & 1
    i = 3
    if i >= len(d):
        return out
    i += 1  # langcod
    if out["num_channels_code"] == 0 and i < len(d):
        i += 1  # langcod2
    if i >= len(d):
        return out
    if out["bsmod"] < 2:
        out["mainid"] = d[i] >> 5
        out["priority"] = (d[i] >> 3) & 3
    else:
        out["asvcflags"] = d[i]
    i += 1
    if i >= len(d):
        return out
    textlen = d[i] >> 1
    i += 1
    if textlen:
        out["text"] = d[i : i + textlen].decode("latin-1", "replace")
    i += textlen
    if i >= len(d):
        return out
    language_flag, language_2_flag = d[i] >> 7, (d[i] >> 6) & 1
    i += 1
    if language_flag and i + 3 <= len(d):
        out["language"] = d[i : i + 3].decode("latin-1", "replace")
        i += 3
    if language_2_flag and i + 3 <= len(d):
        out["language_2"] = d[i : i + 3].decode("latin-1", "replace")
    return out


def parse_pmt(data):
    pmt_pid = None
    for s in sections(data, 0):
        body = s[8:-4]
        for i in range(0, len(body) - 3, 4):
            program = body[i] << 8 | body[i + 1]
            if program != 0:
                pmt_pid = (body[i + 2] & 0x1F) << 8 | body[i + 3]
                break
        if pmt_pid is not None:
            break
    if pmt_pid is None:
        return None
    for s in sections(data, pmt_pid):
        if s[0] != 0x02:
            continue
        program_info_length = (s[10] & 0x0F) << 8 | s[11]
        i = 12 + program_info_length
        end = len(s) - 4
        streams = []
        while i + 5 <= end:
            stream_type = s[i]
            pid = (s[i + 1] & 0x1F) << 8 | s[i + 2]
            es_len = (s[i + 3] & 0x0F) << 8 | s[i + 4]
            es = {
                "pid": pid,
                "stream_type": f"0x{stream_type:02x}",
                "stream_type_name": STREAM_TYPES.get(stream_type, "other"),
                "audio": stream_type in AUDIO_TYPES,
            }
            for tag, d in descriptors(s[i + 5 : i + 5 + es_len]):
                if tag == 0x0A:
                    es["iso639"] = [
                        {
                            "language": d[j : j + 3].decode("latin-1", "replace"),
                            "audio_type": d[j + 3],
                            "audio_type_name": ISO_AUDIO_TYPE.get(d[j + 3], "reserved"),
                        }
                        for j in range(0, len(d) - 3, 4)
                    ]
                elif tag == 0x81:
                    es["ac3_descriptor"] = ac3_descriptor(d)
                elif tag == 0x05:
                    es["registration"] = d[:4].decode("latin-1", "replace")
                elif tag == 0x86:
                    es["caption_service_descriptor"] = True
                else:
                    es.setdefault("other_descriptors", []).append(f"0x{tag:02x}")
            streams.append(es)
            i += 5 + es_len
        return {"pmt_pid": pmt_pid, "streams": streams}
    return None


def bitstream_bsmod(data, pid):
    """bsmod from the first AC-3 frame on `pid`: what the audio itself says it is."""
    for pusi, payload in payloads(data, pid):
        if not pusi or len(payload) < 9 or payload[:3] != b"\x00\x00\x01":
            continue
        es = payload[9 + payload[8] :]
        j = es.find(b"\x0b\x77")
        if j >= 0 and j + 6 <= len(es):
            return es[j + 5] & 7
    return None


def ffprobe(path):
    r = subprocess.run(
        [
            "ffprobe", "-v", "error", "-analyzeduration", "10M", "-probesize", "20M",
            "-show_streams", "-of", "json", path,
        ],
        capture_output=True,
        text=True,
    )
    try:
        streams = json.loads(r.stdout).get("streams", [])
    except json.JSONDecodeError:
        return []
    out = []
    for s in streams:
        if s.get("codec_type") != "audio":
            continue
        out.append(
            {
                "index": s.get("index"),
                "pid": int(s["id"], 16) if "id" in s else None,
                "codec": s.get("codec_name"),
                "channels": s.get("channels"),
                "channel_layout": s.get("channel_layout"),
                "sample_rate": s.get("sample_rate"),
                "bit_rate": s.get("bit_rate"),
                "language": s.get("tags", {}).get("language"),
                "dispositions": sorted(k for k, v in s.get("disposition", {}).items() if v),
                "service_type": next(
                    (
                        d.get("service_type")
                        for d in s.get("side_data_list", [])
                        if d.get("side_data_type") == "Audio Service Type"
                    ),
                    None,
                ),
            }
        )
    return out


def probe(channel, seconds):
    number = channel["GuideNumber"]
    row = {
        "number": number,
        "name": channel["GuideName"],
        "video_codec": channel.get("VideoCodec"),
        "frequency": channel.get("Frequency"),
    }
    fd, path = tempfile.mkstemp(prefix="hdhr-probe-", suffix=".ts")
    os.close(fd)
    try:
        for _ in range(6):
            status, error = capture(number, seconds, path)
            if not (error and error.startswith("805")):
                break
            time.sleep(10)  # all four tuners are busy; wait for one
        row["status"] = status
        if error:
            row["error"] = error
            return row
        with open(path, "rb") as f:
            data = f.read()
        row["bytes"] = len(data)
        row["pmt"] = parse_pmt(data)
        if row["pmt"] is None:
            row["error"] = "no program map in what arrived"
            return row
        for s in (row["pmt"] or {}).get("streams", []):
            if s["stream_type"] == "0x81":
                b = bitstream_bsmod(data, s["pid"])
                s["bitstream_bsmod"] = b
                s["bitstream_bsmod_name"] = BSMOD.get(b)
        row["ffprobe_audio"] = ffprobe(path)
        return row
    finally:
        os.unlink(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="comma separated GuideNumbers")
    ap.add_argument("--skip", default="", help="comma separated GuideNumbers not to tune")
    ap.add_argument("--seconds", type=float, default=5)
    args = ap.parse_args()

    channels = regular_channels()
    only = set(args.only.split(",")) if args.only else None
    skip = set(filter(None, args.skip.split(",")))

    results = {}
    if os.path.exists(OUT):
        with open(OUT) as f:
            results = {r["number"]: r for r in json.load(f)["channels"]}

    order = [c["GuideNumber"] for c in channels]

    def save():
        with open(OUT, "w") as f:
            json.dump({"channels": [results[n] for n in order if n in results]}, f, indent=2)
            f.write("\n")

    for c in channels:
        n = c["GuideNumber"]
        if only and n not in only:
            continue
        if n in skip:
            results[n] = {"number": n, "name": c["GuideName"], "skipped": "not tuned"}
            save()
            continue
        row = probe(c, args.seconds)
        results[n] = row
        save()  # after every channel, so a stopped run keeps what it has
        audio = [s for s in (row.get("pmt") or {}).get("streams", []) if s["audio"]]
        print(
            f"{n:>6} {c['GuideName']:<12} status={row.get('status')} "
            f"{row.get('error', '')} pmt_audio={len(audio)} ffprobe_audio={len(row.get('ffprobe_audio', []))}",
            flush=True,
        )
        time.sleep(0.3)


if __name__ == "__main__":
    main()
