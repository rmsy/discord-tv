"""Turn a recording into the numbers the model trains on.

    python features.py [--pic NAME,...] [--snd NAME,...] [--out DIR]
                       [--device mps|cpu] <recording> [...]

For each recording it writes a folder DIR/<name>/ holding

    pic-<encoder>.npy   float16 [2 x seconds, D]  one row per picture
    snd-<encoder>.npy   float16 [seconds, D]      one row per second
    cues.npz            brightness of each picture, the sound level every
                        0.1 s, and the black stretches of the full-rate video
    meta.json           the source, its length and the sound's lead

An encoder whose file is already there is skipped, so more encoders can be
added later without decoding twice. DIR defaults to $AD_DATA/feat. The files
are made from a broadcast: keep them outside the repo.
"""
import argparse
import json
import os
import time

import numpy as np

import encoders
import media


def data_dir():
    return os.environ.get("AD_DATA") or os.path.expanduser("~/Developer/discord-tv-ad-model/data")


def refuse_repo(path):
    here = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", ".."))
    if os.path.realpath(path).startswith(here + os.sep):
        raise SystemExit(f"refusing to write {path}: inside the repo")


def extract(src, out, pics, snds, device):
    name = os.path.splitext(os.path.basename(src))[0]
    folder = os.path.join(out, name)
    os.makedirs(folder, exist_ok=True)
    meta_path = os.path.join(folder, "meta.json")
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
    lead = media.audio_lead(src)
    t0 = time.time()

    need_cues = not os.path.exists(os.path.join(folder, "cues.npz"))
    todo = [p for p in pics if not os.path.exists(os.path.join(folder, f"pic-{p}.npy"))]
    if todo or need_cues:
        enc = {p: encoders.picture(p, device) for p in todo}
        rows = {p: [] for p in todo}
        mean, std, blacks = [], [], []
        for _, batch in media.pictures(src, blacks):
            grey = batch.reshape(len(batch), -1, 3).mean(axis=2, dtype=np.float32)
            mean.append(grey.mean(axis=1))
            std.append(grey.std(axis=1))
            for p in todo:
                rows[p].append(enc[p](batch).astype(np.float16))
        for p in todo:
            np.save(os.path.join(folder, f"pic-{p}.npy"), np.concatenate(rows[p]))
        pic_cues = dict(mean=np.concatenate(mean), std=np.concatenate(std),
                        blacks=np.array(blacks, np.float64).reshape(-1, 2))
        meta["pictures"] = int(len(pic_cues["mean"]))
        del enc
    t1 = time.time()

    todo_s = [s for s in snds if not os.path.exists(os.path.join(folder, f"snd-{s}.npy"))]
    if todo_s or need_cues:
        enc = {s: encoders.sound_encoder(s, device) for s in todo_s}
        rows = {s: [] for s in todo_s}
        lv = []
        for _, pcm in media.sound(src, lead):
            lv.append(media.levels(pcm))
            for s in todo_s:
                rows[s].append(enc[s](pcm).astype(np.float16))
        for s in todo_s:
            np.save(os.path.join(folder, f"snd-{s}.npy"), np.concatenate(rows[s]))
        meta["sound_seconds"] = int(sum(len(x) for x in lv) * media.LEVEL_STEP)
        if need_cues:
            np.savez(os.path.join(folder, "cues.npz"), levels=np.concatenate(lv), **pic_cues)

    meta.update(name=name, src=os.path.abspath(src), audio_lead=round(lead, 3),
                pic_fps=media.PIC_FPS, level_step=media.LEVEL_STEP)
    json.dump(meta, open(meta_path, "w"), indent=1)
    print(f"{name}: {meta.get('pictures', 0) / media.PIC_FPS / 60:.1f} min, sound leads by "
          f"{lead:.2f} s, pictures {t1 - t0:.0f} s, sound {time.time() - t1:.0f} s",
          flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pic", default="mobileclip2-s2")
    ap.add_argument("--snd", default="panns-cnn14")
    ap.add_argument("--out", default=None)
    ap.add_argument("--device", default=None)
    ap.add_argument("recordings", nargs="+")
    a = ap.parse_args()
    out = a.out or os.path.join(data_dir(), "feat")
    refuse_repo(out)
    device = encoders.pick_device(a.device)
    for src in a.recordings:
        extract(src, out, [p for p in a.pic.split(",") if p],
                [s for s in a.snd.split(",") if s], device)


if __name__ == "__main__":
    main()
