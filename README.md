# Discord TV

A website where a few friends watch over-the-air TV from an HDHomeRun at Isaac's home, usually while they talk on Discord. A friend opens a link and the player starts. They can change channel, look at the guide, turn on captions, pick an audio track, and see how many others are watching.

There are two programs:

- **The home server** (`server/`) runs on a Mac at home. It tunes each channel a friend asks for on the HDHomeRun, encodes it once with ffmpeg, and serves it as HLS to everyone on that channel. TypeScript on Node.
- **The site** (`site/`) is a React app on Cloudflare Workers. It serves the page and nothing else: the picture goes straight from the home server to each friend's browser.

`docs/architecture.md` draws how they fit together, under "Shape".

`shared/` holds what the two agree on: the routes, the requests and replies, and the errors. All three are one pnpm workspace.

## Where to read more

| File                           | What it says                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `docs/requirements.md`         | What v1 does. Its "Decisions since" section wins over anything above it      |
| `docs/architecture.md`         | How the code is laid out and why                                             |
| `docs/findings/`               | What the checks on the real device found                                     |
| `docs/deploy.md`               | Installing the home server on the server Mac, and deploying the site         |
| `docs/runbook.md`              | Day to day once it is deployed, what to check when it is down, numbers       |
| `server/testing/README.md`     | The fake HDHomeRun that every test runs against                              |
| `site/src/dev/README.md`       | The scene gallery: every screen from fixtures                                |
| `site/src/video/dev/README.md` | The video engine alone on a page, to try a stream in a browser or on a phone |
| `design/`                      | The picked screens of the design, for reference                              |
| `CLAUDE.md`                    | How work on a ticket is done                                                 |

## Run it on your own computer

You need Node 22.12 or later, pnpm (`corepack enable` picks the version named in `package.json`) and ffmpeg on the `PATH`. Then, once:

```sh
pnpm install --frozen-lockfile
```

The home server and the site run in two terminals, both from the top of the repo. In development the page looks for the home server at `http://localhost:8080`, the home server's own default.

### With the real HDHomeRun

From a Mac on the same network as the device:

```sh
PASSCODE=pick-one \
DEVICE_URL=http://<the device's address> \
HLS_DIR=/tmp/discord-tv/hls \
SITE_ORIGIN=http://localhost:5173 \
ENCODER=x264 \
pnpm start
```

```sh
pnpm dev
```

Then open `http://localhost:5173/#passcode=pick-one`.

- `ENCODER=x264` carries captions. Left out, a Mac uses its hardware encoder, which costs much less but has no captions (D21 in `docs/requirements.md`).
- The guide comes from Silicondust about once a day, and is kept in `~/.cache/discord-tv/guide` between starts.
- macOS may ask whether Terminal can find devices on the local network. Without a yes the server cannot reach the HDHomeRun.
- Every setting of the home server is listed in `docs/deploy.md`, under "Settings".

### Without the HDHomeRun

The fake device that the tests use runs on its own too. Its MPEG-2 channels play a made-up test stream with captions and two audio tracks, its H.264 channels one with neither, and its guide is on now:

```sh
cd server
node --import tsx testing/main.ts --port 5080 --stream-port 5081 --guide-time "$(date -u +%FT%TZ)"
```

In another terminal, from the top of the repo, start the home server against it:

```sh
PASSCODE=pick-one \
DEVICE_URL=http://127.0.0.1:5080 \
DEVICE_STREAM_URL=http://127.0.0.1:5081 \
GUIDE_URL=http://127.0.0.1:5080/api/xmltv \
GUIDE_CACHE_DIR=/tmp/discord-tv/guide \
HLS_DIR=/tmp/discord-tv/hls \
SITE_ORIGIN=http://localhost:5173 \
ENCODER=x264 \
pnpm start
```

Then `pnpm dev` and the same link as above. `server/testing/README.md` lists what else the fake can do, such as take tuners the way the HDHomeRun app at home does.

### On a phone on the same Wi-Fi

The phone reaches both programs at your computer's address on the network, shown here as `<mac>`:

1. Start the home server as above, with `HOST=0.0.0.0` and `SITE_ORIGIN=http://<mac>:5173` added.
2. Put `HOME_SERVER_URL=http://<mac>:8080` in `site/.dev.vars`. Git ignores that file.
3. Run `pnpm dev --host 0.0.0.0`. Vite prints your computer's address beside "Network".
4. Open `http://<mac>:5173/#passcode=pick-one` on the phone.

### Every screen at once

With `pnpm dev` running, `http://localhost:5173/src/dev/gallery` draws every screen and state from fixtures, with no home server (`site/src/dev/README.md`).

## Test

| Command           | What it runs                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`  | TypeScript over every package                                                                       |
| `pnpm lint`       | ESLint and Prettier. `pnpm format` fixes what Prettier finds                                        |
| `pnpm test`       | Vitest: `shared`, the home server against the fake device, and the site's screens. Needs ffmpeg     |
| `pnpm test:e2e`   | Builds the site, then Playwright in Chromium and WebKit against the fake device and the real server |
| `ops/validate.sh` | The deployment files in `ops/`, with a real Caddy (`docs/deploy.md`, "Checking these files")        |

For the end to end tests, install the browsers once with `pnpm exec playwright install chromium webkit`. They need port 8080 free, and `--project=chromium` runs one browser.

No test touches the real HDHomeRun, a broadcast recording or Silicondust's servers. Every pull request runs all of these in CI.

## Deploy

Once CI passes on main, the site deploys by itself and the home server updates itself when nobody is watching (D34 in `docs/requirements.md`). Isaac sets both up from `docs/deploy.md`.
