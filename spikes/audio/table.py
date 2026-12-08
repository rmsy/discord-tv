#!/usr/bin/env python3
"""Print the per channel audio table for docs/findings/audio.md from probe-results.json."""

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
LAYOUT = {"5.1(side)": "5.1", "stereo": "stereo"}


def marks(pmt_stream, ff):
    """Every place this track is marked as descriptive audio."""
    out = []
    if any(i["audio_type"] == 3 for i in pmt_stream.get("iso639", [])):
        out.append("ISO 639 audio type")
    if pmt_stream.get("ac3_descriptor", {}).get("bsmod") == 2:
        out.append("AC-3 descriptor")
    if pmt_stream.get("bitstream_bsmod") == 2:
        out.append("AC-3 frames")
    if "visual_impaired" in ff["dispositions"]:
        out.append("seen by ffmpeg")
    return out


def main():
    with open(os.path.join(HERE, "probe-results.json")) as f:
        rows = json.load(f)["channels"]
    widest = max((len(r.get("ffprobe_audio", [])) for r in rows), default=1)
    print("| Channel | Name | Tracks | " + " | ".join(f"Track {i + 1}" for i in range(widest)) + " |")
    print("| --- | --- | --- | " + " | ".join(["---"] * widest) + " |")
    for r in rows:
        if not r.get("pmt"):
            # 807 is the device's "no signal". Anything else is shown as it came.
            why = r.get("skipped") or r.get("error", "no data")
            if why.startswith("807"):
                why = "no signal"
            print(f"| {r['number']} | {r['name']} | {why} | " + " | ".join([""] * widest) + " |")
            continue
        by_pid = {s["pid"]: s for s in r["pmt"]["streams"]}
        cells = []
        for a in r["ffprobe_audio"]:
            layout = LAYOUT.get(a["channel_layout"], a["channel_layout"] or "unknown layout")
            rate = f"{int(a['bit_rate']) // 1000}k" if a.get("bit_rate") else "unknown rate"
            text = f"{a['language'] or 'no language'}, {layout}, {rate}"
            m = marks(by_pid.get(a["pid"], {}), a)
            if m:
                text += f". **Descriptive**: {', '.join(m)}"
            cells.append(text)
        cells += [""] * (widest - len(cells))
        print(f"| {r['number']} | {r['name']} | {len(r['ffprobe_audio'])} | " + " | ".join(cells) + " |")


if __name__ == "__main__":
    main()
