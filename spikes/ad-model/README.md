# Ad break model spike

Throwaway code for training a small model that tells ads from programmes, second by second, from recordings of Isaac's channels. It follows the options doc [Ad detection model: architecture and tech stack options](https://claude.ai/artifact/46U6PN3dXtTGJYhs8pV7YW): ready-made picture and sound encoders stay frozen, and only a small model on top learns from marked breaks. Nothing here is linted, built or tested by CI, and nothing in the app imports it. What it found is in [`docs/findings/ad-model.md`](../../docs/findings/ad-model.md).

It runs on the server Mac, by Isaac's ruling of December 21, 2026, for this work only. It never touches the live app: its files live in `~/Developer/discord-tv-ad-model`, it keeps tuners free for viewers, and it never stores a raw recording.

## The steps

Each script's first lines say how to call it.

1. `record.py` records channels from the HDHomeRun as small 360p copies, about 0.2 GB per channel-hour. It never takes a tuner unless another stays free, gives its newest tuner back within 5 s when viewers leave none free, and stops when the disk runs low.
2. `features.py` turns a recording into numbers: one row per picture from a picture encoder (two pictures a second), one row per second from a sound encoder, and the cues ticket 384 used (black frames, silence, brightness). `encoders.py` holds the encoders, `media.py` the decoding. Second 0 is the first picture, and the sound is moved onto that clock.
3. `mark.py` helps mark the breaks by eye: overview sheets, a strip of pictures around an edge, a first guess from the cues, and snapping edges to black frames. Its first lines also give the rule for what counts as a break. The result is one truth file per recording, in the format ticket 384 used.
4. `train.py` trains the small model (`model.py`) and scores it. Recordings named as the exam are never trained on. The mute rules (`decide.py`) are chosen on folds of the training recordings, each scored by a model that never saw it, and then run once on the exam. With `--by channel` a fold is everything from one channel, and the script also prints what each allowance of muted programme per hour buys in ad time caught, with the rules chosen without the channel being scored. Scoring is `spikes/ad-detection/score.py`, so the numbers compare with ticket 384's: wrong mutes first, then ad time caught. With `--use rel` the model is also given, or given only, how much each second resembles the minutes before it. Those numbers cannot tell one programme from another, which the encoder rows can: a model fed the rows alone learned the programmes it was shown and took an unfamiliar one for ads.
5. `apply.py` runs a saved model on other recordings: scored against a truth file, or as a draft of the breaks in an unmarked one.

`study.py` answers two questions in numbers: whether black frames mark the breaks, and how sure a run's models were where they were wrong.

`synth.py` makes made-up recordings with known breaks. They prove the plumbing, not the idea: test patterns are trivially told apart.

## What it writes, and where

Everything goes under `$AD_DATA` (default `~/Developer/discord-tv-ad-model/data`): `small/` recordings, `feat/` features, `truth/` break times, `runs/` models and reports. Recordings, features, pictures and break times come from a broadcast and stay outside the repo; the scripts refuse to write inside it.

## Setting up

Needs ffmpeg with libx264, and Python 3.11 or later with what `requirements.txt` lists, in a private environment. The encoders download their weights on first use, about 1 GB: the picture encoders from Hugging Face, PANNs CNN14 from Zenodo. They land in the caches under `$HOME`, so on the server Mac `features.py` runs with `HOME` set to a folder inside `~/Developer/discord-tv-ad-model`, which keeps them with the rest.

On the server Mac, Python cannot look up `hdhomerun.local` (it hangs, then fails, though curl and ffmpeg can), so `record.py` needs `HDHR_HOST` set to the device's address on the home network.

## What was not run

`mobileclip2-b` and `siglip2-b16` are wired up in `encoders.py` but were never run. `mobileclip2-s0`, `mobileclip2-s2` and `panns-cnn14` were.
