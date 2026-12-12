"""Write a recording's programme changes, from a saved copy of the guide,
into its truth file as seconds from the start of the recording.

    python guide.py guide.json truth.json [HH:MM ...]

The guide is what the HDHomeRun's guide service returned while recording;
it lists programmes from the one airing then, so changes before it was saved
can be given by hand as local clock times. The recording's start comes from
the `.start` file `record.sh` writes beside it.
"""
import json
import sys
from datetime import datetime


def main():
    guide, path, extra = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3:]
    tr = json.load(open(path))
    start = datetime.fromisoformat(open(tr["ts"] + ".start").read().strip()).timestamp()
    day = datetime.fromtimestamp(start)
    times = [p["StartTime"] for ch in guide if ch["GuideNumber"] == tr["channel"]
             for p in ch["Guide"]]
    for hm in extra:
        h, m = map(int, hm.split(":"))
        at = day.replace(hour=h, minute=m, second=0, microsecond=0).timestamp()
        times.append(at + 86400 if at < start else at)  # after midnight
    tr["boundaries"] = sorted({round(t - start) for t in times if 0 < t - start < 4 * 3600})
    json.dump(tr, open(path, "w"), indent=1)
    print(tr["name"], tr["boundaries"])


if __name__ == "__main__":
    main()
