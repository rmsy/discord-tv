"""Questions about the recordings and a run, answered in numbers.

    python study.py cuts [--feat DIR] truth/*.json
    python study.py probs <run-dir> truth/*.json
    python study.py rules <run-dir> [--by channel|recording] [--feat DIR] truth/*.json

`cuts` asks whether black frames mark the breaks: how many breaks start and
end at one, and how many black frames fall in the programme, where they
would be false alarms. "Quiet" ones have silence within half a second.

`probs` asks how sure a run's held-out models were: the share of programme
seconds, and of ad seconds, given at least each chance of being an ad. A
model that is wrong and sure cannot be fixed by stricter mute rules.

`rules` tries today's mute rules on a run's saved held-out chances, without
training again, and prints what each allowance of muted programme buys.
"""
import argparse
import json
import os

import numpy as np

import dataset
import decide
from features import data_dir

SILENT_DB = -50.0


def cuts(a):
    feat = a.feat or os.path.join(data_dir(), "feat")
    print(f"{'recording':28s} breaks  start at black  end at black   blacks in the programme")
    tot = np.zeros(6)
    for path in a.truth:
        tr = json.load(open(path))
        cues = np.load(os.path.join(dataset.feature_folder(tr, feat), "cues.npz"))
        blacks, levels = cues["blacks"], cues["levels"]
        hours = len(levels) / 10 / 3600
        at = lambda t: any(b[0] - 1 <= t <= b[1] + 1 for b in blacks)
        quiet = lambda b: levels[max(int(b[0] * 10) - 5, 0):int(b[1] * 10) + 6].min(initial=0) < SILENT_DB
        show = [b for b in blacks if not any(s - 1 <= b[1] and b[0] <= e + 1 for s, e in tr["breaks"])]
        row = np.array([len(tr["breaks"]), sum(at(s) for s, _ in tr["breaks"]),
                        sum(at(e) for _, e in tr["breaks"]), len(show),
                        sum(bool(quiet(b)) for b in show), hours])
        tot += row
        line(tr["name"], row)
    line("all", tot)


def line(name, r):
    print(f"{name:28s} {int(r[0]):6d}  {int(r[1]):14d}  {int(r[2]):12d}   "
          f"{int(r[3])} ({r[3] / r[5]:.1f} an hour), {int(r[4])} of them quiet")


def probs(a):
    saved = np.load(os.path.join(a.run, "probs.npz"))
    steps = (0.5, 0.9, 0.99, 0.999)
    print(f"{'recording':28s} programme seconds at or over {steps}   ad seconds likewise")
    show_all, ad_all = [], []
    for path in a.truth:
        tr = json.load(open(path))
        p = saved_chances(saved, tr["name"])
        if p is None:
            continue
        ok = ~np.isnan(p)
        frac = dataset.overlap(tr["breaks"], len(p))
        ok &= dataset.overlap(tr.get("unsure", []), len(p)) == 0
        show, ad = p[ok & (frac < 0.02)], p[ok & (frac > 0.98)]
        show_all.append(show)
        ad_all.append(ad)
        share(tr["name"], show, ad, steps)
    share("all", np.concatenate(show_all), np.concatenate(ad_all), steps)


def rules(a):
    feat = a.feat or os.path.join(data_dir(), "feat")
    saved = np.load(os.path.join(a.run, "probs.npz"))
    recs, probs = [], []
    for path in a.truth:
        tr = json.load(open(path))
        p = saved_chances(saved, tr["name"])
        if p is not None:
            probs.append(p)
            recs.append(dataset.marks(tr, feat, len(p)))
    group = dataset.group_key(a.by)
    decide.print_frontier(decide.frontier(decide.grid(recs, probs), [group(r) for r in recs]))


def saved_chances(saved, name):
    """A recording's chances in a run's probs.npz, held out or exam."""
    key = next((k for k in saved.files if k.split("/", 1)[1] == name), None)
    return None if key is None else saved[key]


def share(name, show, ad, steps):
    f = lambda x: "  ".join(f"{(x >= s).mean() * 100:5.1f}%" for s in steps) if len(x) else "-"
    print(f"{name:28s} {f(show)}     {f(ad)}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("cuts")
    c.add_argument("--feat", default=None)
    c.add_argument("truth", nargs="+")
    c.set_defaults(run_it=cuts)
    p = sub.add_parser("probs")
    p.add_argument("run")
    p.add_argument("truth", nargs="+")
    p.set_defaults(run_it=probs)
    r = sub.add_parser("rules")
    r.add_argument("run")
    r.add_argument("--by", choices=("recording", "channel"), default="channel")
    r.add_argument("--feat", default=None)
    r.add_argument("truth", nargs="+")
    r.set_defaults(run_it=rules)
    a = ap.parse_args()
    a.run_it(a)


if __name__ == "__main__":
    main()
