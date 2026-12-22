"""Run a trained model over recordings it has not seen.

    python apply.py <run-dir> [--feat DIR] <truth.json | features-folder>...

For a truth file it scores the model's mutes against the marked breaks, as
`train.py` does for its exam. For a bare features folder it prints the
breaks the model would mute, which is a draft to check by eye when marking
a new recording.
"""
import argparse
import json
import os

import numpy as np
import torch

import dataset
import decide
from features import data_dir
from model import Head, predict
from train import table


def unmarked(folder, pic, snd):
    name = os.path.basename(os.path.normpath(folder))
    stub = {"name": name, "breaks": []}
    path = os.path.join(folder, "_none.json")
    json.dump(stub, open(path, "w"))
    try:
        return dataset.load(path, os.path.dirname(os.path.normpath(folder)), pic, snd)
    finally:
        os.remove(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("run")
    ap.add_argument("--feat", default=None)
    ap.add_argument("items", nargs="+")
    a = ap.parse_args()
    feat = a.feat or os.path.join(data_dir(), "feat")
    saved = torch.load(os.path.join(a.run, "model.pt"), map_location="cpu")
    model = []
    for state in saved.get("states") or [saved["state"]]:
        model.append(Head(**saved["cfg"]))
        model[-1].load_state_dict(state)
    rows = []
    for item in a.items:
        if item.endswith(".json"):
            rec = dataset.load(item, feat, saved["pic"], saved["snd"])
            rows.append(decide.score_recording(rec, predict(model, rec), **saved["rules"]))
        else:
            rec = unmarked(item, saved["pic"], saved["snd"])
            prob = predict(model, rec)
            marks = decide.decide(prob, rec["blacks"], **saved["rules"])
            starts = [round(x[1], 1) for x in marks if x[0] == "MUTE"]
            ends = [round(x[1], 1) for x in marks if x[0] == "UNMUTE"]
            ends += [float(rec["seconds"])] * (len(starts) - len(ends))
            print(json.dumps({"name": rec["name"], "draft_breaks": [list(b) for b in zip(starts, ends)],
                              "ad_share_of_time": round(float(np.nanmean(prob >= 0.5)), 3)}))
    if rows:
        table(rows)
        print("TOTAL", json.dumps(decide.total(rows)))


if __name__ == "__main__":
    main()
