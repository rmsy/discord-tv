# Ad break detection spike

Throwaway code for ticket 384. What it found is in `docs/findings/ad-detection.md`. Nothing here is linted, built or tested, and nothing imports it.

- `record.sh` records channels from the HDHomeRun as raw transport streams, reconnecting when a stream drops, and leaves a tuner free.
- `process.sh` does everything the review needs from one recording: `extract.py`, Comskip with `comskip.ini`, a TSDuck scan for SCTE-35, and `overview.py`.
- `frames.py` decodes a recording or a live stream into what the detector sees: grey frames 5 times a second, the audio level every 0.2 s, and black stretches of the full-rate video.
- `extract.py` saves those to an `.npz`, so the detector can be replayed without decoding again.
- `detect.py` is the detector. `replay` runs it on an `.npz`; `live` runs it on a stream or a file at real-time pace and gives the same decisions.
- `score.py` scores decisions against hand-checked breaks: a decision made up to 6 s after an edge still counts from the edge, since the page plays 8 s behind. `evaluate.py` runs and scores the detector over a set of recordings: the first hour (the tuning hours), `--held-out` for the rest, or `--all`.
- `guide.py` adds the programme changes from a saved copy of the guide to a recording's break times, as the detector's `boundaries`.
- `snap.py` moves each hand-placed edge to the black frame within 1.5 s of it.
- `tunes.py` measures how long the logo takes to learn after a tune, cold and from a logo learned earlier.
- `comskip_check.py` compares Comskip's breaks with the hand-checked ones.
- `cpu.sh` measures the CPU the live detector and its ffmpeg use.
- `repeats.py` counts ads that aired more than once.
- `overview.py`, `sheet.sh`, `strip.py` and `cues.py` are for placing break edges by eye: a picture every 10 s, chosen moments, every frame of a stretch, and the black frames and silences near a moment.

Recordings, `.npz` files, Comskip output, contact sheets, the copy of the guide and the hand-checked break times are recordings of a broadcast, or made from them. They stay outside the repo, in `~/discord-tv-captures`; `record.sh` refuses a folder inside it.

Recording needs the home network, since it reads from the HDHomeRun at `hdhomerun.local` (or `HDHR_HOST`). Everything else runs on a recording.

Needs ffmpeg, TSDuck, Comskip built from source, and Python with numpy.
