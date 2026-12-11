# Architecture

How Discord TV is built. What it does is in `docs/requirements.md`; this file is about the code. Requirement codes (T3, P4, D7) refer to that document.

This began as the starting architecture, written before any code. Ticket 6 has since fixed the contract (`shared/README.md`) and ticket 10 how the server's parts plug together ([How the server is wired](#how-the-server-is-wired)). "The stream" follows what the check tickets found on the real device (`docs/findings/`).

## Shape

Two programs and one shared package, in one pnpm workspace:

- **`site/`**: a React single-page app served by a Cloudflare Worker at `tv.isaacmoore.me`. The Worker serves the built app and one route, `GET /config`, which returns the contact name and the home server's address from Workers variables. The Worker never touches video.
- **`server/`**: the home server, TypeScript on Node. Once Isaac has deployed it, it runs on the server Mac behind Caddy at `tv-home.isaacmoore.me`. It talks to the HDHomeRun, runs ffmpeg, and serves JSON, an event stream and HLS files.
- **`shared/`**: the contract between them, as zod schemas and their types.

The browser loads the page from Cloudflare, reads `/config`, and from then on talks only to the home server. Video goes straight from home to each viewer (S3).

```
friend's browser ── page, /config ──▶ Cloudflare Worker (tv.isaacmoore.me)
        │
        └── JSON, events, HLS ──▶ Caddy ──▶ Node server ──▶ ffmpeg ◀── HDHomeRun
                                  (tv-home.isaacmoore.me, the Mac at home)
```

## Layout

```
shared/              API types and zod schemas used by site and server (frozen after ticket 6)
  fixtures/          one fixture per design scene and per state the design does not draw
server/
  index.ts           starts everything
  config.ts          every setting, read from the environment and validated
  runtime.ts         the clock, the log, the state container, the event bus and the clock tick
  core/              PURE, clock injected. No I/O, no Date.now(), no environment.
    state.ts         server state types
    index.ts         barrel; the only import path other code uses
    lineup.ts        which channels friends can watch (ticket 11)
    tuners.ts        who gets a tuner (ticket 12)
    sessions.ts      who is watching, idle timeout (ticket 13)
    ffmpeg-args.ts   the ffmpeg command for a channel (ticket 14)
    guide.ts         now and next, time windows (ticket 15)
  device/            HDHomeRun client and channel registry (ticket 16); poller.ts (ticket 31)
  transcode/         ffmpeg supervisor and the HLS folder for each channel (ticket 17)
  guide/             daily XMLTV download, parse, cache (ticket 15); channel logos (ticket 310)
  http/
    app.ts           every route registered, access check in front of all of them (ticket 10)
    access.ts        the passcode check (ticket 18)
    channels.ts  guide.ts            (ticket 29)
    watch.ts  hls.ts                 (ticket 30)
    events.ts                        (ticket 31)
    logos.ts                         (ticket 310)
  testing/           fake HDHomeRun, synthetic sample streams, fixtures (README.md says how to use each)
    harness.ts       startTestServer: the whole server on the fake device and a clock the test moves
    fake-clock.ts  capture-log.ts    that clock, and a log a test can read
site/
  worker/            serves the app and /config
  src/main.tsx  App.tsx   entry, and the rule that picks the phone layouts
  src/styles/  src/ui/    tokens, fonts and the shared primitives (ticket 8)
  src/player/             PlayerScreen (pure) and the player chrome
  src/channels/  guide/  menus/  prompts/  states/  phone/    screen components, all pure
  src/video/              hls.js wrapper and sync, no UI
  src/api/                home server client, heartbeat, events, browser storage
  src/pages/              PlayerPage, PhonePage, usePlayer, useShortcuts, useTracks: the live containers
  src/dev/                scene gallery from fixtures, dev builds only
ops/                 example Caddyfile and launchd service, for Isaac to install (ticket 37)
e2e/                 Playwright
spikes/              throwaway code from the check tickets; not linted, not built
docs/                requirements, architecture, findings, deploy, runbook
design/              the picked screens (reference only, never imported)
scripts/             issue-start.sh
```

## How the server is wired

`server/index.ts` is the only place the parts are put together, and the tickets that fill the parts never edit it. It exports `startServer({ config, log, clock })`. `pnpm start` calls it with `loadConfig(process.env)` and the system clock, and a test calls it through `startTestServer` (`server/testing/README.md`) with the fake device's addresses and a clock it moves by hand.

### Factories

Each module exports a `create…` factory. It takes `{ config, runtime, log }` and the modules made before it, and returns the module without starting anything:

```ts
const runtime = createRuntime({ clock, log, sessions: config.sessions });
const base = { config, runtime, log };

const device = createDevice(base);
const guide = createGuide({ ...base, device });
const transcoder = createTranscoder({ ...base, device });
const poller = createPoller({ ...base, device });
const app = createApp({ ...base, device, guide, transcoder });
```

A module reaches another only through what its factory was given. Nothing imports a module's instance, and no module reads the environment: the settings arrive as `config`.

### Starting and stopping

`startServer` starts the parts in this order and resolves once the port is open:

1. `device.start()` reads the lineup. If the device cannot be reached, the server does not start.
2. `device.discover()` says how many tuners there are, and `runtime.set({ tuners: createTunerState(TunerCount) })` records it.
3. `guide.start()` reads the guide's cache and the list of logos it keeps. It does not wait for a download or a logo.
4. `poller.start()`, then `runtime.start()`, which starts the clock tick.
5. The HTTP app listens on `config.host` and `config.port`, and `listening` is logged with the address.

If any step fails, everything already started is stopped and `startServer` rejects. `pnpm start` then logs `start_failed` and exits with status 1.

`stop()` closes the HTTP server and its open connections first, because an open event stream or segment would keep it waiting. Then it stops the clock tick, the poller, the guide, the transcoder and the device. A part that fails to stop is logged and the rest still stop. Calling it twice is safe, and so is every module's `stop` when its `start` never ran.

Until their tickets land, the modules' stubs do nothing in `start` and `stop`, so that the server starts, and say in a comment which ticket fills them. `device.discover()` is already real, because the server needs the number of tuners to start. A route's stub throws "not implemented", which the app answers as `server_error`.

### The runtime

`createRuntime` in `server/runtime.ts` makes the one thing every part shares. It holds the clock, the state and the events, and talks to nothing.

- **The state** is `ServerState` from `core/state.ts`: `channels`, `tuners`, `sessions` and `guide`. Read it as `runtime.state`. It is never changed in place.
- **`runtime.set({ channels, tuners, guide })`** replaces the parts it is given. The device module puts the channels friends can watch there, the guide module puts the parsed guide there with the channels' logos, and whoever takes or frees a tuner puts the new `TunerState` there. The routes read the guide from the state, not from the guide module.
- **Availability announces itself.** When a change to `tuners` changes which channels can be watched, `set` publishes `availability`. Nobody who takes or frees a tuner announces it.
- **`runtime.applySessions(step)`** is the only way the sessions change. `step` is what a function of `core/sessions.ts` gave back. The runtime stores its state and publishes its effects in order: `viewers` and `channel-empty`.

  ```ts
  const step = heartbeat(runtime.state.sessions, id, interacted, now);
  runtime.applySessions(step);
  ```

- **`runtime.events.on(type, listener)`** hears every event of one type, in the order they happened, and returns the function that stops it. An event published by a listener waits its turn. A listener that throws is logged and the others still hear.
- **The tick.** Once started, the runtime runs `tickSessions` every second (`TICK_INTERVAL_MS`) and applies the result. A route calls `runtime.tick()` itself when it must not act on a session the next tick would drop.

`Clock` is `now()` and `setTimeout(task, delayMs)`, which returns its own cancel. A task that starts a read returns its promise, so that a test can wait for it with `FakeClock.settled()`. It is the clock the server reads, so that a test can move time. What time it is always comes from `runtime.clock.now()`. Which clock a wait uses depends on what it waits for:

- **A moment in the server's own time** uses `runtime.clock.setTimeout`, never the global one, so that a test moves it by hand. The session tick (which also checks the idle timeout against `now()`), when the poller next asks and when the next guide download is due are all of this kind.
- **How long to wait for the device or ffmpeg** uses the real clock: `AbortSignal.timeout`, or the global `setTimeout`. The limit on one request to the device, on a tune, on ffmpeg's first segments, on ffmpeg stopping, on a guide download and on fetching one logo are all of this kind. `device.discover()`, for one, gives the device 10 seconds to answer with `AbortSignal.timeout`. The device and ffmpeg run in real time, even under `startTestServer`, so such a limit kept on the fake clock would never pass unless a test moved time, and a test that moves two hours to expire sessions would end every one at once.

`Logger` writes one line of JSON for each event. The passcode, a `DeviceAuth`, a query string and anything about a viewer are never passed to it. As a second guard it blanks a passcode or a `DeviceAuth` that reaches it inside an address or a header.

### The HTTP app

`createApp` in `server/http/app.ts` registers every route of the contract once. In front of them, in this order:

1. **The request log**: method, path, status and time taken. Never the query, which can carry the passcode. An HLS file that was served is not logged, because a page asks for one every second or so.
2. **CORS**, for the site's origin alone. It wraps everything after it, so a refusal, an error and an unknown address all carry its headers.
3. **The access check**, `createAccessCheck` in `access.ts`. No route runs without the passcode.

A route is a factory too: `RouteFactory` is `(server: ServerContext) => Handler`, and `ServerContext` is `{ config, runtime, log, device, guide, transcoder }`. `createApp` calls each factory once as the server starts, so a route sets itself up there, by listening to `runtime.events` for example, and not on its first request. That is before anything has started: the state still has no channels, no guide and no tuners. A factory can listen, but a route reads `runtime.state` when a request arrives. The first `availability` is published during the start, when the number of tuners is recorded. `createWatchRoutes` returns `watch`, `heartbeat` and `leave` together, because the three share whatever starts and stops a channel.

An address or a method the contract does not have is answered `bad_request`. A route that throws is logged as `request_failed` and answered `server_error`.

### Settings

`loadConfig` in `server/config.ts` is the only place the environment is read. It names every setting it finds missing or wrong at once, in a `ConfigError`, and `pnpm start` prints that in plain words. `SETTINGS` there lists them all, and `docs/deploy.md` (ticket 37) lists them for Isaac. Two are not in the ticket plan:

- `HOST`: the address to listen on. `127.0.0.1` unless set, which is where Caddy reaches it. It must be an IPv4 or IPv6 address, not a name such as `localhost`, and `loadConfig` names a wrong one with the other wrong settings. An address that is not this Mac's still fails only when the server tries to listen.
- `DEVICE_STREAM_URL`: where the device's streams are. Port 5004 of the device unless set. The fake device's streams are on another port, so tests set it.

## One channel, one tuner, one transcode

The HDHomeRun gives every connection its own tuner, so sharing has to happen in the server (T1).

1. A page asks to watch a channel.
2. The registry (`server/device/`) looks the channel up. Hidden channels do not exist as far as the routes are concerned (D7).
3. The allocator (`core/tuners.ts`) answers: join the transcode already running, start a new one, or refuse because no tuner is free. A refusal lists the channels that can be joined (T3). The number of tuners comes from the device, not from a constant.
4. To start, the supervisor (`server/transcode/`) opens the device's stream through the device client, reads the channel's audio tracks from its first bytes, and pipes it into ffmpeg. Opening the stream itself, instead of handing ffmpeg the address, keeps the device's status and headers visible, which is how "all tuners in use", no signal and a failed tune are told apart (T7).
5. ffmpeg writes HLS into that channel's folder, and the supervisor writes the master playlist beside it. The channel is ready once enough segments exist for the picture and for every audio track, and the page is answered.
6. Everyone on the channel plays the same files.
7. When the last viewer leaves or expires, ffmpeg is stopped, the folder is deleted and the tuner is free.

The watch route (ticket 30) owns this orchestration. Nothing else starts or stops a transcode.

A tuner taken by someone at home in the HDHomeRun app is seen by the poller (ticket 31) reading the device's `status.json`. It counts as busy and its channel cannot be joined (T4).

## Sessions and the idle timeout

A session is a random id and nothing else (A5). The page sends a heartbeat while a channel is open, and the heartbeat says whether the viewer has interacted. A page that stops sending heartbeats is dropped after a short interval.

After 2 hours without interaction the session enters the prompt state and the page shows "Still watching?". Without an answer in 60 seconds the session is released (T6, D9). Both durations are configuration, so tests can shorten them.

`core/sessions.ts` is pure. The clock tick in `server/runtime.ts` drives it.

## The stream

Standard HLS: H.264 and AAC, 2 second segments, one quality (S1, S2). Input is whatever the channel broadcasts, MPEG-2 or H.264, usually interlaced, with AC-3 audio. `core/ffmpeg-args.ts` is one pure function from a channel, the number of audio tracks in its stream and the configuration to an argument list, with a VideoToolbox variant for the Mac and an x264 variant for CI (D21).

**Captions** travel inside the picture, and only x264 carries them. ffmpeg's VideoToolbox encoder damages the stream when asked to, so its variant asks for none (`docs/findings/captions.md`). The Mac runs VideoToolbox all the same and has no captions until ffmpeg is fixed (D21, issue 55).

**Audio tracks** each get a playlist of their own beside the picture's, so a page can change track without the picture stopping (`docs/findings/audio.md`). Two things follow, and both are the supervisor's:

- ffmpeg has to be told the exact tracks before it starts, and stops if told of one that is not there. Only the stream says which tracks a channel has. The supervisor reads them from the stream's first bytes, by reading the program map table or by running ffprobe on the first megabyte, and tells `core/ffmpeg-args.ts` how many there are. The table is also the only place most descriptive tracks are marked.
- ffmpeg's own master playlist cannot name a track or mark one as descriptive. The supervisor writes the master playlist that pages load, with each track's name, language and whether it is descriptive, and takes the line that describes the picture from ffmpeg's own.

## Sync

Friends talk over the picture on Discord, so being in step with each other matters more than the delay behind live (T5). Playlists carry timestamps, and the heartbeat response carries the server's time and a target delay. Each page holds its player at that delay with small changes of playback speed, and jumps only when far off. The logic is a pure function in `site/src/video/sync.ts` (ticket 35).

## Access

The passcode is an environment variable on the home server. The page reads it from the link, keeps it in the browser, and sends it with every request, HLS playlists and segments included (A2, D16). An event stream cannot send headers, so the server accepts the passcode by header or by query on every route. The contract (ticket 6) fixes the details.

A refusal has one shape and carries CORS headers. Without them the browser would report a network error and the page could not tell "private" from "offline" (A3, A4). Only the site's origin is allowed by CORS.

The passcode, `DeviceAuth` and anything identifying a viewer never appear in logs.

## What the page is told, and how

- **Asked for**: channels with now and next and their logos, a window of the guide, a channel's logo, watch (start, join, leave, heartbeat).
- **Pushed**: viewer counts and availability, over server-sent events, with a full snapshot on connect (D23).
- **Never sent**: a tuner count (D5), or anything about another viewer beyond counts.

## Guide

The server downloads Silicondust's free XMLTV guide once every 20 to 28 hours at a random time, with a fresh `DeviceAuth` read from the device (D27). The parsed guide is cached on disk. A failed download keeps the old guide. A channel with no guide data still appears, without titles.

### Channel logos

A channel's logo is the `<icon>` the guide gives it (D33). The server keeps its own copy of each and serves it, so a viewer's browser never contacts Silicondust. `server/guide/logos.ts` decides what is fetched and how a logo is judged, and the guide module (`server/guide/index.ts`) runs it.

- **When.** At a start, for the cached guide, the guide module fetches every logo the guide names that has no copy yet and may be fetched ("From where", below). After each download it fetches every one the guide names, copy or not, in full, to check the copies. Either way it fetches them one at a time, and skips an `<icon>` from anywhere else without a word. That never holds up the guide: a new copy, or one whose picture changed, is put in the guide in the state as it arrives. A fetch that fails is logged as `logo_download_failed`; a copy already listed in `logos.json` stays, and a logo without one is tried again after the next download or at the next start. The guide's cache keeps each channel's `<icon>` address, so a restart knows them before it downloads.
- **From where.** Only a PNG straight under `https://img.hdhomerun.com/channels/`, such as `US19616.png`, with no query. When `GUIDE_URL` is not Silicondust's, as with the fake device, only `/channels/` on the guide's own host is fetched instead, and nothing of Silicondust's (`logosBase`). A redirect is followed only to an address that is allowed too. A reply over 1 MB, or slower than 15 seconds on the real clock, is refused.
- **Dark or not.** Each logo is decoded with `node:zlib` alone (`server/guide/png.ts`) and is `dark` when it is under 3:1 contrast against black, as `docs/findings/logos.md` measured it, so the page draws it white. A file that is not a PNG the server can read, or in which nothing shows, counts as no logo.
- **On disk.** The copies are in `<guideCacheDir>/logos/` as `<id>.png`, and `logos.json` there gives each guide address its `{ id, dark }`. An id is the name in the address and the start of a hash of the picture, such as `US19616-3fa2b1c4d5`, so an id always names the same picture and a browser may keep it. A changed picture gets a new id, and the old id is no longer served from the moment the new one is in the state: a page still showing the old id gets a 404 for it, unless its browser kept the picture, and `Logo` (`site/src/ui/Logo.tsx`) draws no picture there until the page has the new id. At the end of each round of fetches, at a start or after a download, `logos.json` is saved without the addresses the guide in use no longer names, and only once it is saved is every copy no entry uses deleted: old pictures, logos no longer named, and copies a stop left half written. A round a stop cuts short, or one before there is any guide, deletes nothing.
- **In the state.** The guide module puts each channel's logo on `runtime.state.guide.logos`, by channel number. A channel missing there has no logo, or none yet. A whole-server test that needs a logo waits for it, since logos arrive after the guide.
- **Served.** `GET /channels` gives each channel its `logo`, or null. `GET /logos/<id>.png` (`server/http/logos.ts`) serves the copy, behind the passcode check like every route, with the passcode in the query because an `<img>` cannot send a header (`logoUrl` in `shared/` writes the address). It serves only an id in `runtime.state.guide.logos`, answers anything else 404 `unknown_channel`, and lets the browser keep a logo for a day.

## The site

`PlayerScreen` and every screen component are pure: typed props and action interfaces in, no fetching, no storage. Live data arrives only through `site/src/pages/`, and channel logos through a context the pages provide ([Channel logos](#channel-logos)):

- `usePlayer` holds the live state and is shared by `PlayerPage` and `PhonePage`.
- `useShortcuts` and `useTracks` are called from the page and filled by their own tickets.
- `site/src/video/` plays the stream and never shows UI. `site/src/api/` talks to the server and to browser storage.

The rule that chooses the phone layouts lives in `App.tsx`: a touch screen whose shorter side is at most 500px. Width alone is not enough, because the phone in landscape is 844px wide. Size alone is not enough either: a small window on a computer keeps the desktop layout (D31).

The browser remembers the last channel, the volume, favorites and the last drawer tab (C3, C4). None of it is sent to the server.

### Channel logos

Logos are the one piece of live data that reaches the screens without a prop. A React context, `Logos` in `site/src/ui/logos.ts`, holds a function that gives each channel's logo by its number: the image's address and whether it is dark, so that the page draws it white (D33). `Logo` in `site/src/ui/` reads it, and every screen draws a channel's logo through `Logo`. A context rather than props because some screens, the tuning screen among them, are given a channel's number and name but not the channel itself.

- `usePlayer` builds the function with `findLogos`, from the channels as last listed and the logo's address on the home server, passcode included (`logoUrl` in `shared/`). Without a passcode it finds no logos. `PlayerPage` and `PhonePage` provide it around the screen.
- The scene gallery provides its own, with made-up stand-in pictures from `site/src/dev/logos.ts`.
- Anything rendered without a provider, such as a unit test that leaves it out, finds no logos. It looks as it does for a channel with no logo: the drawer, the guide and the phone's lists show the channel's name in its logo's place, and the now playing line and the tuning screen leave the logo out.

The address still starts in `site/src/pages/`, so the screens fetch nothing themselves: the browser loads each image from the address it is given.

### Scene gallery

`site/src/dev/` renders every fixture scene through `PlayerScreen` in a desktop frame, in phone frames of 390 by 844 and 844 by 390, and in a small desktop window of 854 by 480. It includes the states the design does not draw: no signal, failed tune, an unavailable drawer row, empty favorites, a channel with no captions or one audio track, channel number entry, and a first visit. Screen tickets are built and reviewed against it.

## Working in parallel

Tickets are cut by files, not by features, so that agents in separate worktrees never edit the same file.

- Wave 0 freezes the contract (ticket 6) and leaves a typed stub at the final path of every module: `server/core/*` from ticket 6, the server modules and routes from ticket 10, the screens and pages from ticket 9. A stub names the ticket that replaces it and throws "not implemented". The `start` and `stop` of the server modules are the exception: they do nothing, so that the server starts ([How the server is wired](#how-the-server-is-wired)).
- Later tickets fill their own files. Registration, wiring and barrels already exist, so nobody edits `server/http/app.ts`, `server/core/index.ts`, `PlayerScreen.tsx` or `PlayerPage.tsx` to plug themselves in.
- Ticket 5 installs every dependency and owns CI. Nobody else edits a `package.json` or the lockfile.
- `shared/` is frozen once ticket 6 merges.
- Docs are the exception: a ticket updates any Markdown doc or README that describes its own change, in the same pull request, even outside its files. Two tickets that touch the same doc meet at the rebase.

## Tests

- **Unit**: Vitest, with separate projects for `shared`, `server` and `site`. `server/core/` is tested on a fake clock with no I/O.
- **Server against the fake device**: `server/testing/` has a fake HDHomeRun, a fake guide endpoint and sample streams generated by ffmpeg at test time (interlaced MPEG-2 with captions and two audio tracks, and an H.264 variant). Its guide's logos point at the fake, which serves synthetic PNGs in their place. Tests can make tuners busy, give no signal, fail a tune and tune slowly. `startTestServer` in `server/testing/harness.ts` starts the whole server against the fake on a clock the test moves by hand, and keeps its log. CI installs ffmpeg and uses the x264 encoder.
- **End to end**: Playwright in Chromium and WebKit against the fake device, the real server and the built site.
- **Never in a test**: the real HDHomeRun, a broadcast recording, or Silicondust's servers (D22).
- **On the real device**: the three check tickets at the start, and the rehearsal (ticket 42) at the end. All of them run on Isaac's dev Mac, never on the server Mac (D28).

## Deploys

This project only develops the application (D28). Deploys run by themselves once CI passes on main (D34), and the site and the home server update separately:

- **The site** is deployed from GitHub Actions by a workflow that runs after CI and deploys only when CI passed on a push to main in this repository, never on a pull request (ticket 358). When a newer merge cancels an older one's CI run, only the newer commit is deployed. The Cloudflare token lives in the GitHub environment `production`, which accepts only main, so a workflow started from any other branch cannot reach it. The deploy does not wait for the home server.
- **The home server** runs under launchd on the server Mac, behind Caddy, with its settings in an environment file outside the repo. An updater, also under launchd, moves it to the newest commit on main that passed CI and restarts it only when nobody is watching (ticket 359). Isaac stops viewers himself when an update cannot wait.
- **Merges to main** need the "CI passed" check, through a ruleset Isaac turns on.

Because the two update at different times, a friend can have a new site against an old home server, or a page opened before a deploy against a new home server. Every version of each must keep working with the version of the other before and after it.

Isaac sets all of this up and runs it. An agent writes the workflow, the updater and their notes, and never deploys, starts or re-runs a deploy, or runs anything on the server Mac.

What the repo holds for him is files and notes: an example Caddyfile and launchd services in `ops/` and the steps in `docs/deploy.md` (ticket 37), and `docs/runbook.md` (ticket 42). The router, the port forward, DNS and keeping the Mac awake are his and are not covered by any ticket. No secret, token or home IP address goes into the repo.
