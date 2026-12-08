# Captions spike (ticket 2)

Throwaway code that answered ticket 2's questions. The answers are in
`docs/findings/captions.md`. Nothing here is linted, built or imported.

It needs `ffmpeg` 8 with VideoToolbox and libx264 (Homebrew's build has both),
Node 22, and the HDHomeRun on the same network.

| File | What it does |
| --- | --- |
| `transcode.sh` | One MPEG-TS input (a file or stdin) to HLS, with the VideoToolbox or x264 encoder and a choice of deinterlacing. |
| `live.sh` | Tunes one channel, pipes it into `transcode.sh`, and prints the time to first bytes and to the first, second and third segment. Holds one tuner. |
| `measure.sh` | Transcodes a capture several ways and prints the CPU each way used and whether the captions came through. |
| `serve.mjs` | Serves the test page and `out/` to the home network. |
| `index.html` | hls.js test page: captions on and off, three ways of playing, delay behind live, and a status box. |

## Run it

```bash
spikes/captions/live.sh 5.1 x264 frame 600   # ten minutes of channel 5.1
node spikes/captions/serve.mjs               # in another terminal
```

Open the address `serve.mjs` prints. On the iPhone use the one marked "other
devices on this network".

Each browser that has the page open sends what it sees to
`out/reports.log` every 2 seconds: the caption tracks, the caption on screen,
the delay behind live. Add `&auto=1` to the page address to have captions
turn off after 25 seconds and on again after 40 without a click. A browser
stops reporting while its page is hidden or the screen is locked.

To repeat the CPU numbers, record a channel somewhere outside the repo and
hand it to `measure.sh`:

```bash
curl -o ~/capture-5.1.ts "http://hdhomerun.local:5004/auto/v5.1?duration=75"
spikes/captions/measure.sh ~/capture-5.1.ts x264:frame x264:field vt:frame vt-cc:frame
```

## Keep out of the repo

`out/` is ignored. It holds transcoded broadcast video, which must never be
committed (D22). The same goes for any raw capture from the device.
