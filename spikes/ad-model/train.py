"""Train the small model on marked recordings and score it honestly.

    python train.py [--pic NAME] [--snd NAME] [--exam NAME,...] [--use pic,snd,cue,rel]
                    [--feat DIR] [--out DIR] [--epochs N] truth/*.json

Recordings named in --exam are never trained on: they are the exam. The
rest are split into folds by recording. Each fold is scored by a model that
never saw it, and the mute rules (`decide.py`) are chosen on those scores:
the setting that catches the most ad time within the wrong-mute budget.
Then one model is trained on all of them and run once on the exam with the
chosen rules.

Writes DIR/model.pt (weights and settings), DIR/report.json and
DIR/probs.npz (the chance of ad for every second of every recording), in
$AD_DATA/runs/<time> unless --out says otherwise. Never the repo.
"""
import argparse
import json
import os
import time

import numpy as np
import torch

import dataset
import decide
from features import data_dir, refuse_repo
from model import LOOKAHEAD, Head, predict

CROP = 512


def crops(recs, rng, count):
    """Random stretches of CROP seconds, padded with weight 0 if short."""
    lengths = np.array([r["seconds"] for r in recs], np.float64)
    out = {k: [] for k in ("pic", "snd", "cue", "rel", "y", "w")}
    for i in rng.choice(len(recs), count, p=lengths / lengths.sum()):
        r = recs[i]
        a = int(rng.integers(0, max(r["seconds"] - CROP, 0) + 1))
        for k in out:
            x = r[k][a:a + CROP]
            if len(x) < CROP:
                x = np.concatenate([x, np.zeros((CROP - len(x), *x.shape[1:]), x.dtype)])
            out[k].append(x)
    return {k: torch.from_numpy(np.stack(v)) for k, v in out.items()}


def fit(recs, epochs, seed, use, device="cpu", quiet=False, rel_of="both", **shape):
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    model = Head(recs[0]["pic"].shape[1], recs[0]["snd"].shape[1], dataset.CUES, use=use,
                 rel_dim=dataset.REL if "rel" in use else 0, **shape).to(device)
    if "rel" in use:
        rel = np.concatenate([r["rel"] for r in recs])
        model.rel_mean.copy_(torch.from_numpy(rel.mean(0)))
        model.rel_std.copy_(torch.from_numpy(rel.std(0) + 1e-3))
        # Picture columns first, then sound, then how much past there is.
        # An endless spread turns the half left out into zeros, here and
        # wherever the saved model is run.
        half = (dataset.REL - 1) // 2
        if rel_of == "pic":
            model.rel_std[half:2 * half] = float("inf")
        elif rel_of == "snd":
            model.rel_std[:half] = float("inf")
    steps = max(8, int(sum(r["seconds"] for r in recs) / CROP / 16 * 4))
    opt = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=0.05)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, total_steps=epochs * steps)
    for epoch in range(epochs):
        model.train()
        seen = 0.0
        for _ in range(steps):
            b = {k: v.to(device) for k, v in crops(recs, rng, 16).items()}
            logits = model(b["pic"], b["snd"], b["cue"], b["rel"])
            # Output t judges second t - LOOKAHEAD.
            logits, y, w = logits[:, LOOKAHEAD:], b["y"][:, :-LOOKAHEAD], b["w"][:, :-LOOKAHEAD]
            loss = (torch.nn.functional.binary_cross_entropy_with_logits(
                logits, y, reduction="none") * w).sum() / w.sum().clamp(min=1)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            seen += loss.item()
        if not quiet and (epoch + 1) % 5 == 0:
            print(f"  epoch {epoch + 1}/{epochs}  loss {seen / steps:.4f}", flush=True)
    return model


def per_second(recs, probs):
    """How often a single second is called right at 0.5, edges left out."""
    right = total = 0
    for r, p in zip(recs, probs):
        ok = (r["w"] > 0) & ~np.isnan(p)
        right += ((p[ok] >= 0.5) == (r["y"][ok] > 0.5)).sum()
        total += ok.sum()
    return round(float(right / max(total, 1)), 4)


def table(rows):
    for r in rows:
        print(f"  {r['name']:28s} wrong mutes {r['false_mutes']:2d}  {r['false_mute_s']:6.1f} s  "
              f"longest {r['longest_false_mute_s']:5.1f} s   ad caught "
              f"{(r['ad_share'] or 0) * 100:5.1f}% of {r['ad_s']:6.0f} s")
        if r["false_mute_at"]:
            print(f"      muted the show at {r['false_mute_at']}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pic", default="mobileclip2-s2")
    ap.add_argument("--snd", default="panns-cnn14")
    ap.add_argument("--exam", default="")
    ap.add_argument("--use", default="pic,snd,cue",
                    help="inputs: pic, snd, cue, and rel (how much each second "
                         "resembles the minutes before it)")
    ap.add_argument("--feat", default=None)
    ap.add_argument("--out", default=None)
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--by", choices=("recording", "channel"), default="recording",
                    help="what a fold never splits: the parts of one recording, or "
                         "everything from one channel (the stricter test)")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--width", type=int, default=96)
    ap.add_argument("--dilations", default="1,2,4,8,16,32",
                    help="how far back the model reads; 1,2,4 is a quarter minute")
    ap.add_argument("--rel-of", choices=("both", "pic", "snd"), default="both",
                    help="which the rel input is taken from: the picture, the sound, or both")
    ap.add_argument("--learn-from", type=int, default=0,
                    help="let each fold's model learn from at most this many of the "
                         "other groups, to see what more recordings buy")
    ap.add_argument("--models", type=int, default=1,
                    help="train this many, differing only in their random start, "
                         "and average their calls")
    ap.add_argument("--drop", type=float, default=0.2)
    ap.add_argument("--in-drop", type=float, default=0.4,
                    help="share of the encoder numbers hidden in training")
    ap.add_argument("truth", nargs="+")
    a = ap.parse_args()
    feat = a.feat or os.path.join(data_dir(), "feat")
    out = a.out or os.path.join(data_dir(), "runs", time.strftime("%Y%m%d-%H%M%S"))
    refuse_repo(out)
    os.makedirs(out, exist_ok=True)
    use = tuple(a.use.split(","))
    if set(use) - {"pic", "snd", "cue", "rel"}:
        raise SystemExit(f"--use takes pic, snd, cue and rel, not {a.use!r}")
    shape = dict(width=a.width, dilations=tuple(int(d) for d in a.dilations.split(",")),
                 drop=a.drop, in_drop=a.in_drop, rel_of=a.rel_of)

    recs = [dataset.load(t, feat, a.pic, a.snd) for t in a.truth]
    names = {x for x in a.exam.split(",") if x}
    unknown = names - {r["name"] for r in recs}
    if unknown:
        raise SystemExit(f"--exam names no truth file here: {sorted(unknown)}")
    exam = [r for r in recs if r["name"] in names]
    train = [r for r in recs if r["name"] not in names]
    hours = lambda rs: sum(r["seconds"] for r in rs) / 3600
    ad = lambda rs: sum(float(r["y"].sum()) for r in rs) / 3600
    print(f"train: {len(train)} recordings, {hours(train):.1f} h, {ad(train):.2f} h of ad;  "
          f"exam: {len(exam)} recordings, {hours(exam):.1f} h, {ad(exam):.2f} h of ad")

    # Each training recording scored by a model that never saw it, nor the
    # other parts of the same recording (or, with --by channel, anything
    # else from its channel).
    key = dataset.group_key(a.by)
    groups = sorted({key(r) for r in train})
    folds = min(a.folds, len(groups))
    fold_of = [groups.index(key(r)) % folds for r in train] if folds else []
    held = [None] * len(train)
    if folds >= 2:
        for f in range(folds):
            inside = [r for i, r in enumerate(train) if fold_of[i] != f]
            if a.learn_from:
                # The groups after the held-out one, so each fold drops others.
                allowed = {groups[(g + 1 + k) % len(groups)] for k in range(a.learn_from)
                           for g in range(len(groups)) if g % folds == f}
                inside = [r for r in inside if key(r) in allowed]
            print(f"fold {f + 1}/{folds}: held out",
                  [r["name"] for i, r in enumerate(train) if fold_of[i] == f], flush=True)
            m = [fit(inside, a.epochs, a.seed + f + 1000 * k, use, quiet=True, **shape)
                 for k in range(a.models)]
            seen = per_second(inside, [predict(m, r) for r in inside])
            print(f"  the recordings it learned from: {seen * 100:.1f}% of seconds right", flush=True)
            for i, r in enumerate(train):
                if fold_of[i] == f:
                    held[i] = predict(m, r)
        scored = decide.grid(train, held)
        ranked = decide.sweep(scored)
        params, cv = ranked[0]
        front = decide.frontier(scored, [key(r) for r in train])
        print(f"held-out folds: {per_second(train, held) * 100:.1f}% of seconds right")
        print("rules chosen on the folds:", params, "->", cv,
              "(within the wrong-mute budget)" if decide.passes(cv) else "(NOT within budget)")
        table([decide.score_recording(r, p, **params) for r, p in zip(train, held)])
        decide.print_frontier(front)
    else:
        params, cv, ranked, front = dict(decide.DEFAULTS), None, [], []
        print("nothing to split into folds: default rules")

    print("final model on all training recordings", flush=True)
    model = [fit(train, a.epochs, a.seed + 100 + 1000 * k, use, **shape) for k in range(a.models)]
    report = {"args": vars(a), "pic": a.pic, "snd": a.snd, "use": list(use),
              "lookahead": LOOKAHEAD, **shape,
              "train": [r["name"] for r in train], "exam": [r["name"] for r in exam],
              "rules": params, "folds": cv,
              "folds_frontier": [{"rules": p, **t} for p, t in ranked[:15]],
              "allowances": front}
    probs = {f"fold/{r['name']}": p for r, p in zip(train, held) if p is not None}
    if exam:
        scored = [predict(model, r) for r in exam]
        rows = [decide.score_recording(r, p, **params) for r, p in zip(exam, scored)]
        report["exam_total"], report["exam_rows"] = decide.total(rows), rows
        report["exam_seconds_right"] = per_second(exam, scored)
        probs.update({f"exam/{r['name']}": p for r, p in zip(exam, scored)})
        print(f"EXAM: {report['exam_seconds_right'] * 100:.1f}% of seconds right")
        table(rows)
        print("EXAM TOTAL", json.dumps(report["exam_total"]))
    torch.save({"states": [m.state_dict() for m in model], "cfg": model[0].cfg,
                "pic": a.pic, "snd": a.snd,
                "lookahead": LOOKAHEAD, "rules": params}, os.path.join(out, "model.pt"))
    np.savez(os.path.join(out, "probs.npz"), **probs)
    json.dump(report, open(os.path.join(out, "report.json"), "w"), indent=1)
    print("wrote", out)


if __name__ == "__main__":
    main()
