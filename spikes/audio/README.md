# Audio track spike

Throwaway code for ticket 3. What it found is in `docs/findings/audio.md`. Nothing here is linted, built or tested, and nothing imports it.

- `probe.py` reads the audio streams of every regular channel, one tuner at a time, and writes `probe-results.json`.
- `table.py` prints the per channel table in the findings from `probe-results.json`.
- `package.sh` packages one channel, or a capture, as HLS with one audio rendition per broadcast track.
- `serve.mjs` serves that HLS folder, the test page and hls.js, and logs which files a player fetches.
- `index.html` is the test page: hls.js by default, the browser's own player with `?native=1`.
- `drive.mjs` drives the page in Chrome or WebKit, switches tracks and reports what happened.

Captures and HLS output are recordings of a broadcast. They stay outside the repo; `package.sh` refuses an output folder inside it.

All of it needs the home network, since it reads from the HDHomeRun at `hdhomerun.local` (or `HDHR_HOST`).
