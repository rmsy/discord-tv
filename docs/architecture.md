# Architecture

How Discord TV is built. What it does is in `docs/requirements.md`; this file is about the code. Requirement codes (T3, P4, D7) refer to that document.

This began as the starting architecture, written before any code. Ticket 6 has since fixed the contract (`shared/README.md`) and ticket 10 how the server's parts plug together ([How the server is wired](#how-the-server-is-wired)). "The stream" follows what the check tickets found on the real device (`docs/findings/`).

## Shape

Two programs and one shared package, in one pnpm workspace:

- **`site/`**: a React single-page app served by a Cloudflare Worker at `tv.isaacmoore.me`. The Worker serves the built app and one route, `GET /config`, which returns the contact name and the home server's address from Workers variables, and names the site's version in a header. The Worker never touches video.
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
  instrument.ts      starts Sentry before everything else, when SENTRY_DSN is set (issue 414)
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

`server/index.ts` is the only place the parts are put together, and the tickets that fill the parts never edit it. It exports `startServer({ config, log, clock, version })`. `pnpm start` calls it with `loadConfig(process.env)`, the system clock and the commit `readVersion` (`server/version.ts`) reads with `git rev-parse HEAD`, and a test calls it through `startTestServer` (`server/testing/README.md`) with the fake device's addresses and a clock it moves by hand.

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
5. The HTTP app listens on `config.host` and `config.port`, and `listening` is logged with the address and the commit (`version`).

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

1. **The version header.** Every answer, a refusal or a preflight too, carries `Home-Server-Version` with the commit the server runs, so anyone can tell without the passcode which version the server Mac runs (issue 368). CORS exposes it to the page. A server that could not read its commit sends none. It is outside the contract on purpose: an older page ignores it, and nothing in the site reads it.
2. **The request log**: method, path, status and time taken. Never the query, which can carry the passcode. An HLS file that was served is not logged, because a page asks for one every second or so.
3. **CORS**, for the site's origin alone. It wraps everything after it, so a refusal, an error and an unknown address all carry its headers.
4. **The access check**, `createAccessCheck` in `access.ts`. No route runs without the passcode.

A route is a factory too: `RouteFactory` is `(server: ServerContext) => Handler`, and `ServerContext` is `{ config, runtime, log, device, guide, transcoder, version }`. `createApp` calls each factory once as the server starts, so a route sets itself up there, by listening to `runtime.events` for example, and not on its first request. That is before anything has started: the state still has no channels, no guide and no tuners. A factory can listen, but a route reads `runtime.state` when a request arrives. The first `availability` is published during the start, when the number of tuners is recorded. `createWatchRoutes` returns `watch`, `heartbeat` and `leave` together, because the three share whatever starts and stops a channel.

An address or a method the contract does not have is answered `bad_request`. A route that throws is logged as `request_failed` and answered `server_error`.

### Settings

`loadConfig` in `server/config.ts` is the only place the environment is read, except for `SENTRY_DSN`, which `server/instrument.ts` reads first, and `pnpm start` reads again to know whether to wait for Sentry as it stops ("Monitoring" below). It names every setting it finds missing or wrong at once, in a `ConfigError`, and `pnpm start` prints that in plain words. `SETTINGS` there lists them all, and `docs/deploy.md` (ticket 37) lists them for Isaac. Two are not in the ticket plan:

- `HOST`: the address to listen on. `127.0.0.1` unless set, which is where Caddy reaches it. It must be an IPv4 or IPv6 address, not a name such as `localhost`, and `loadConfig` names a wrong one with the other wrong settings. An address that is not this Mac's still fails only when the server tries to listen.
- `DEVICE_STREAM_URL`: where the device's streams are. Port 5004 of the device unless set. The fake device's streams are on another port, so tests set it.

### Monitoring

The home server reports its errors, traces and some log lines to Sentry, project `discord-tv-server` in the `moore-media` organization (issue 414). `server/instrument.ts` holds all of it.

- **Started first.** Node loads `instrument.ts` with `--import`, after `tsx` and before `index.ts`, so that Sentry wraps Hono, Node's HTTP server and `fetch` before the server loads them: `pnpm start` and `ops/start-server.sh` both do. Only with `SENTRY_DSN` set and right does it call `Sentry.init`. Tests, CI, the end to end tests and the dev Mac have none, so nothing is sent. `loadConfig` names a wrong one, and the server stops as for any wrong setting.
- **Errors.** Sentry's Hono integration reports an error a route throws, before `onError` answers it `server_error`, and a crash or an unhandled rejection is reported before the server stops, as Node would stop it anyway (Sentry's own default for a rejection only warns, and would keep a broken server running). An error answered with a 3xx or 4xx, such as a wrong passcode, is not reported. The release is the commit `readVersion` reads, the same as `Home-Server-Version`; the environment is `production`; the server's name is `home-server`, not the Mac's.
- **Traces.** `sampleTrace` starts a trace only for a request from a page, and follows the page's own trace where the page sends one, as it does for its requests made while it loads (issue 415): none for `/hls/…`, `/logos/…` and `/events`, one heartbeat in ten, every other request. The server's own work, such as reading the device's status every two seconds, starts none: since SDK 11 a `fetch` made outside a request would start a trace of its own, and the status reads alone would fill the free plan.
- **Logs.** `copyLogsTo` in `server/runtime.ts` gives monitoring a copy of each line any logger writes, redacted the same way. Every `warn` and `error` goes to Sentry's logs, and of the `info` lines only `listening`, `transcode_started`, `transcode_stopped` and `guide_downloaded`.
- **Stopping.** Sentry sends log lines every 5 seconds and spans in batches, and would send the rest only as Node runs out of work, which `process.exit()` skips. So on SIGINT or SIGTERM, once everything has stopped, `pnpm start` waits for `flushMonitoring` to send what Sentry still holds, for at most 4 seconds, well inside the 20 seconds launchd and the updater give it (issue 420). Without `SENTRY_DSN` it waits for nothing, and does not load Sentry.
- **What stays.** `dataCollection` keeps no IP address, browser, header, cookie, body or a function's variables, and blanks `passcode` in a query (Sentry's own list blanks `DeviceAuth`, which has "auth" in it). `beforeSend`, `beforeBreadcrumb`, `beforeSendSpan` and `beforeSendLog` blank the passcode, `DeviceAuth` and bearer tokens in everything else that goes, with the log's own `redactText`, and drop the browser, which Sentry puts on every request's span whatever it is told. `instrument.test.ts` runs a small app behind it in a process of its own, with a stand-in for Sentry, and checks what arrives.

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

When a heartbeat finds its session gone (`unknown_session`), the page tells a stop for idle from a lost session by the `stopsAt` it was last given (`site/src/api/heartbeat.ts`). Past that moment the session stopped for idle, and the page stays stopped. Before it, the session was lost to missed heartbeats or a server restart, and the page asks for the channel again by itself. A page that has not learned `stopsAt`, not since "Keep watching" either, and whose last `UNREAD_LIMIT` heartbeats (five minutes' worth) told it nothing, is in the dark: it may be a page that cannot read the answers, and asking again each time the server stops it for idle would keep a tuner for good. When its session ends, or its picture stops, it stays stopped.

## The stream

Standard HLS: H.264 and AAC, 2 second segments, one quality (S1, S2). Input is whatever the channel broadcasts, MPEG-2 or H.264, usually interlaced, with AC-3 audio. `core/ffmpeg-args.ts` is one pure function from a channel, the number of audio tracks in its stream and the configuration to an argument list, with a VideoToolbox variant for the Mac and an x264 variant for CI (D21).

**Captions** travel inside the picture, and only x264 carries them. ffmpeg's VideoToolbox encoder damages the stream when asked to, so its variant asks for none (`docs/findings/captions.md`). The Mac runs VideoToolbox all the same and has no captions until ffmpeg is fixed (D21, issue 55).

**Audio tracks** each get a playlist of their own beside the picture's, so a page can change track without the picture stopping (`docs/findings/audio.md`). Two things follow, and both are the supervisor's:

- ffmpeg has to be told the exact tracks before it starts, and stops if told of one that is not there. Only the stream says which tracks a channel has. The supervisor reads them from the stream's first bytes, by reading the program map table or by running ffprobe on the first megabyte, and tells `core/ffmpeg-args.ts` how many there are. The table is also the only place most descriptive tracks are marked.
- ffmpeg's own master playlist cannot name a track or mark one as descriptive. The supervisor writes the master playlist that pages load, with each track's name, language and whether it is descriptive, and takes the line that describes the picture from ffmpeg's own.

## Sync

Friends talk over the picture on Discord, so being in step with each other matters more than the delay behind live (T5). Playlists carry timestamps, and the heartbeat response carries the server's time and a target delay. Each page holds its player at that delay with small changes of playback speed, and jumps only when far off, or when the picture stands still with nothing loaded where it is, as when a page comes back after being held (issue 399). A jump lands past the target by what jumps cost that browser, timed like changes of speed and apart for a jump that also starts a paused picture, so that the picture is on target when it moves on from there (issue 405). The logic is a pure function in `site/src/video/sync.ts` (ticket 35).

## Access

The passcode is an environment variable on the home server. The page reads it from the link, keeps it in the browser, takes it out of the address bar with `history.replaceState` so a screen share or a copied address does not show it, and sends it with every request, HLS playlists and segments included (A2, D16). An event stream cannot send headers, so the server accepts the passcode by header or by query on every route. The contract (ticket 6) fixes the details.

A refusal has one shape and carries CORS headers. Without them the browser would report a network error and the page could not tell "private" from "offline" (A3, A4). Only the site's origin is allowed by CORS.

The passcode, `DeviceAuth` and anything identifying a viewer never appear in logs.

## What the page is told, and how

- **Asked for**: channels with now and next and their logos, a window of the guide, a channel's logo, watch (start, join, leave, heartbeat).
- **Pushed**: viewer counts and availability, over server-sent events, with a full snapshot on connect (D23).
- **Never sent**: a tuner count (D5), or anything about another viewer beyond counts.

## Across versions

Isaac decided on 11 December 2026 that deploys become automatic and that the site does not wait for the home server (issue 357 records it as D34, and issues 358 and 359 build it). Once they are, the site and the home server update separately. The site goes out minutes after a merge passes CI. The home server follows later, once nobody is watching, or by Isaac's hand when its updater stops for a file he copies himself. So for a while, sometimes days, a friend's page runs one version and the home server another, both ways round: a new site against an old home server, and an old page, open since before a deploy, against a new home server.

### The rule

A change to what the site and the home server send each other works with the previous version of the other side, in both directions, and with any older one still running: the server Mac can lag main by more than one merge, and a page left open can be older still: it reloads for a newer site only once nothing plays ([A newer site](#a-newer-site)), and an hour can pass before it looks. That covers the contract in `shared/`, the routes and the headers they take, the event stream, and the HLS files the page plays. Any change to `shared/` already needs Isaac's ruling (`shared/README.md`). A change that cannot keep this rule says so, and needs his ruling on that too.

- **Add a field as optional.** A new field in an answer is optional in its schema, so that an older server's answer without it still reads, and the page does what it did before the field existed when it is missing. The server still always sends it, as `null` when it has no value (`shared/README.md`). It is made required only once both sides have moved, as a change of its own. Channel logos went this way: `logo` came in optional (e4bec01) and was made required once the server sent it everywhere (0f6a069). A new field in a request is optional too: an older server drops it, and a newer one still answers a request without it.
- **Add no new value to something the other side already reads.** No new error code, no new shape of `availability`, no new kind of tune failure. An older page refuses the whole answer that carries one, or that part of an event (below). Add a new field or a new event type instead: an older page drops both without a word.
- **Keep what a field may hold.** Neither tighten nor loosen an existing field, such as the pattern of a channel number or a logo id. The side with the older schema refuses the whole answer or request. The one exception is the last step of a change both sides have made, such as making an added field required once every version still running sends it.
- **Remove in steps.** A field the server sends stays until no page reads it: first the site stops needing it, and only once that site is out, and pages opened before it are closed or have reloaded, does the server stop sending it. A field the page sends stays until no server requires it: first the server stops requiring it, and only once that server runs on the server Mac does the page stop sending it. The server Mac can lag main for days, so a step that waits for it waits until it runs the new version: every answer from the home server names its commit in the `Home-Server-Version` header ("Which version is running" in `docs/runbook.md`, issue 368).
- **Ask only for what the server has.** A new route or header waits until the server Mac runs a server that takes it. An older server answers an address it does not know with `bad_request`, and its CORS preflight refuses a header it does not list (`server/http/app.ts` allows `Authorization`, `Content-Type`, and Sentry's `sentry-trace` and `baggage` since issue 411), which the page takes for offline. The page sends those two since issue 415 ("One trace with the home server" under [Monitoring](#monitoring-1)), once the server Mac ran issue 411's commit, cf90ef5, or a later one. A new query parameter is like a new request field: an older server drops it without a word (`server/http/guide.ts`), so the page must not count on it being heard.
- **Keep the stream as the page reads it.** The page plays the playlist the watch answer names, labels the audio menu with each track's `NAME` and `LANGUAGE` from the master playlist (`server/transcode/master-playlist.ts`), finds captions inside the picture, and syncs on the segments' `EXT-X-PROGRAM-DATE-TIME` (`playingDate` in `site/src/video/engine.ts`). Changing any of these, or the codecs, breaks pages already open.
- **Keep what the browser stored readable, both ways.** A newer site reads what an older one stored, and an older tab still open reads what a newer one stores. `site/src/api/storage.ts` reads each value on its own and treats one it cannot read as a first visit, so changing a stored value's shape loses it for every friend, their favorites for one, and an old tab's next change writes the old shape back over the new.

### What each side does with what it does not expect

As the code stood on 11 December 2026. Both sides use the same zod schemas from `shared/` (zod 4).

- **A field it does not know**, in an answer or a request: dropped without a word. `z.object` strips keys it does not know, both in the page's `call` (`site/src/api/request.ts`) and in each route's `safeParse` (`server/http/watch.ts`, `server/http/guide.ts`).
- **An answer missing a field, or with a value the page's schema does not allow**: `call` takes the whole answer for offline, as the contract says of an answer that is not its own. What the viewer sees depends on the route (`site/src/pages/usePlayer.ts`):
  - `GET /channels`: the offline screen, whenever the page checks the home server: when it opens, from the offline screen, and when the event stream drops while nothing is on, as it does when the home server restarts. The page is no use until the two match again. A later refresh of the list just keeps the one the page has.
  - `POST /watch`: the page asks `/channels` to see whether the server is there. If it answers, the channel's failed tune message shows.
  - `POST /watch/heartbeat`: ignored (`site/src/api/heartbeat.ts`). The picture plays on, but the page never learns when "Still watching?" is due, so the prompt never shows. Once five minutes of answers have gone unread, the page is in the dark ("Sessions and the idle timeout"): when the server drops the idle session, or the picture stops, it stays stopped and the viewer picks the channel again, so an unattended page does not keep a tuner.
  - `GET /guide`: the guide keeps what it had, empty if nothing, and is asked for again later.
- **An error code the page does not know**: `errorResponseSchema` refuses it, so `call` takes it for offline too, with the same results route by route. On `/watch`, where a new failure is likeliest, that ends at the failed tune message, a fair stand-in.
- **An event the page does not know**: an event whose `type` it does not know is ignored (`readEvent` in `site/src/api/events.ts`). Each part of an event of a known type is read on its own: a `viewers` or `availability` it cannot read is skipped, so the page keeps the last one it read, and the other part of a snapshot still arrives.
- **A request from an older page**: a field the server requires and the page leaves out is answered `bad_request`, which the page shows on `/watch` as a failed tune and ignores on a heartbeat. Every field the server requires today has been in the contract since ticket 6, so no page still open lacks one.
- **A page open across a site deploy** goes on running the code it loaded. The whole app is a stylesheet and a few scripts, all loaded when the page opens ([Monitoring](#monitoring-1)), so nothing is left to ask for later. While a channel plays it does not reload, so a page left playing for hours, or one whose `/config` cannot be read, can be several versions behind the home server, not one. Once nothing plays it reloads for the newer site ([A newer site](#a-newer-site)). The only files it may still ask for are the font's subsets, each fetched the first time a character needs it. A Worker serves only the files of its current version ([version skew](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/)), so if a deploy changed the font files, an old page draws those characters in a fallback font.
- **A reload, or a page opened after the deploy**, gets the new site at once: static assets are sent with `Cache-Control: public, max-age=0, must-revalidate` ([headers](https://developers.cloudflare.com/workers/static-assets/headers/)), and `/config` with `no-store` (`site/worker/index.ts`).

Between the site and the home server on main, nothing breaks today: each reads the other in full. Each case above becomes a break only when a change departs from the rule. One break does depend on what the server Mac runs: today's site requires `logo` on every channel (0f6a069, 10 December), so a home server from before it, which may leave `logo` out of `/channels`, gets every page the offline screen once the site deploys.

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
- Usage counts go to Analytics from `site/src/pages/` alone, never from a screen ([Usage](#usage)).
- `site/src/video/` plays the stream and never shows UI. `site/src/api/` talks to the server and to browser storage.

The rule that chooses the phone layouts lives in `App.tsx`: a touch screen whose shorter side is at most 500px. Width alone is not enough, because the phone in landscape is 844px wide. Size alone is not enough either: a small window on a computer keeps the desktop layout (D31).

The browser remembers the last channel, the volume, favorites and the last drawer tab (C3, C4). None of it is sent to the server.

### Monitoring

The page reports its errors and page-load traces to Sentry, project `discord-tv-site` in the `moore-media` organization (issue 413). `site/src/monitoring/` holds all of it, started by `main.tsx` before anything else.

- **Only production reports.** The DSN is `SENTRY_DSN` in the production environment's variables in `site/wrangler.jsonc`, which `site/vite.config.ts` builds into the page as `import.meta.env.SENTRY_DSN`. `pnpm dev`, `pnpm build`, unit tests and end to end tests have none, so `Sentry.init` is never called and nothing is sent.
- **What goes.** Uncaught errors and unhandled rejections, a picture the video engine gave up on, and a trace of the page's load with the requests made during it, but not the picture's playlists and segments, logos or the event stream. Requests after the load, the heartbeat every 10 seconds among them, get no span, which would soon fill the free plan. The release is the page's build (`SITE_BUILD`). Aborted requests and plays, a refused `play()` and ResizeObserver warnings are ignored. No Replay and no feedback widget.
  - The engine's `fail` reports a `media` or `ended` error (`monitoring/video.ts`) as a `VideoError`, one issue per kind (fingerprint `["video-error", kind]`), tagged `video.error` with the kind and, where hls.js gave up, `video.details` with its name for what went wrong and `video.status` with the home server's answer. A page reports the same kind, name and status once: it asks again for a channel whose picture stopped, and again on every tune. A home server that is off (`unreachable`) or a wrong passcode (`unauthorized`) is normal and the page shows it, so neither is reported.
- **What stays.** Nothing that names a friend beyond their browser and OS: `dataCollection` keeps no IP address, cookie or body and no header but the User-Agent, and the friend's language and time zone are left out. `beforeSend`, `beforeBreadcrumb` and `beforeSendSpan` blank the passcode in everything that goes (`scrub.ts`), in a query or a fragment, the way the server's logger does: the page's own address, hls.js's playlist and segment addresses, logo addresses and `/events` all carry it, and it can be there before the page reads it. `privacy.test.ts` checks this with the real SDK.
- **The tunnel.** The page sends its reports to `/relay` on its own origin, without cookies, so that ad blockers let them through. The Worker forwards each to Sentry without the SDK, as Sentry's "Tunneling" page asks: only the body, with none of the friend's headers, only for an envelope whose DSN is the site's own, and only to that DSN's host. With no DSN it forwards nothing.
- **Source maps and commits.** In the deploy workflow alone, `SENTRY_AUTH_TOKEN` makes the build upload the page's source maps to Sentry, leave them out of the files the Worker serves, and link the release to the commits since the last one, which Sentry reads from GitHub through its GitHub integration (issue 422; without the integration only the deployed commit is linked). Once the home server reports to Sentry (issue 414), it names its release by the same commit, so its events share that release and its commits. A step that fails warns and the deploy goes on.
- **The libraries' file.** Every library, React, hls.js and Sentry among them, goes into a file of its own, loaded with the app when the page opens. It changes only when one of them does, so after most deploys a browser downloads only the app again. Nothing is loaded later: a page left open across a deploy would ask for a file the Worker no longer serves.

- **One trace with the home server.** A request to the home server's channels, guide, watch, heartbeat or leave that gets a span, so one made while the page loads, carries the page's trace on as `sentry-trace` and `baggage`, and the server's spans for it join the page's trace (issue 415). The address is the `homeServerUrl` of `/config`, which `usePlayer` hands to `traceToHomeServer` in `propagation.ts`. Before that, and to anywhere else, the page's own Worker included, nothing carries it. A request with no span, such as a heartbeat once the page has loaded, carries nothing either: Sentry would send a trace of its own for it, marked as not sampled, and the server would then keep none of that request, where without one it traces it as before. The picture's files, logos and the event stream never carry it, and nor does the leave sent as the page closes, which goes with no preflight. `propagation.test.ts` checks which requests carry it with the real SDK, and `e2e/tracing.spec.ts` that the page plays against the real home server with the headers, through `site/src/monitoring/dev/traced.html`, the page itself with Sentry started, which no other development build does.

### Usage

The page counts how friends use it in Google Analytics for Firebase (issue 429). `site/src/analytics/` holds it: `startAnalytics`, and one typed `track(event, params)`, whose events and what each carries are in `events.ts`.

- **Only production counts.** The config is the five `FIREBASE_*` variables of the production environment in `site/wrangler.jsonc`, which `site/vite.config.ts` builds into the page as JSON, `import.meta.env.FIREBASE_CONFIG`. The page takes it only when all five are filled in (`readConfig`). `pnpm dev`, `pnpm build`, unit tests and end to end tests have none: Firebase is never started, nothing is kept, and nothing goes to Google (`off.test.ts` checks this with the real SDK).
- **From the pages, never a screen.** `usePlayer` and `useTracks` call `track`, never a screen, which stays pure. A viewer's choice is counted in the action the screens and `useShortcuts` both call, so a click and a key count the same: captions on or off, a change of sound, a favorite, opening the guide or the channels, and the answer to "Still watching?" (only once it was on screen). What the engine reports is counted where the page's state changes, so the browser's own player counts as the page's controls do: the sound coming on, and the picture going full screen or into picture in picture. So is what the page moves to, whatever caused it: a channel's picture coming on past the tuning screen, a channel that could not be had, and the offline and private screens. A channel asked for again by itself is not counted again. `channel_left` carries the seconds a channel's picture was seen in one stretch, on a page that was shown or in picture in picture, sent as it goes off and as the page is hidden or closed, since a hidden phone tab may be thrown away without warning; a channel's `channel_left` seconds add up to the time it was watched.
- **When it starts.** Analytics loads Google's `gtag.js`, so `usePlayer` starts it only once tuning is over: the first picture is on, or the page has settled on a screen with none. Events from before then wait, a hundred at most. By then `takePasscode` has taken the passcode out of the address bar; a page whose address still holds one, where the browser could not keep it, never starts Analytics. Firebase itself is in the libraries' file with everything else ([Monitoring](#monitoring-1)).
- **What goes.** `page_location` and `page_referrer` are the address with no query or fragment, through `scrubText` from monitoring as a second guard. Google signals and ad personalization are off. Events carry only channel numbers and fixed words, never the passcode, an address, the home server's address or anything typed. `privacy.test.tsx` runs the live page with a made-up passcode in the link's query and fragment, and in the referrer, and finds it in nothing handed to Firebase.
- **Blocked.** A browser that blocks Google's analytics is not counted, and plays as without it. Firebase logs its failures to the console, never as an error or an unhandled rejection, so nothing reaches Sentry.

The page asks the home server for nothing new ("Ask only for what the server has" under [Across versions](#across-versions)).

### A newer site

A page left open reloads itself once a newer site is out, so that it never falls more than a little behind the home server (issue 362).

- Each build of the site has an id: the commit it was built from, or a made-up one where git cannot say. `site/vite.config.ts` builds the same id into the page (`import.meta.env.SITE_BUILD`) and into the Worker's variables (`SITE_BUILD`, for every environment, so `wrangler.jsonc` names none), and the Worker names it on `/config` in a `Site-Version` header. A header rather than a field of `SiteConfig`, which is the frozen contract's. So a deploy reloads open pages, and a change made only in the Cloudflare dashboard does not: the site's variables live in `wrangler.jsonc`, and it has no secrets.
- `usePlayer` reads `/config` each time it checks the home server and once an hour, until it names another build than the page's own (`shouldReloadFor` in `site/src/api/config.ts`). It compares with the build it runs, not with what `/config` first said, so a deploy that lands while the page loads, or while `/config` cannot be read, still reaches it (issue 369). A tab reloads only once for each build `/config` names, so that while two builds are out at once, as while a deploy spreads, a page served the older one again stays on it rather than reloading over and over. Then it waits until nothing is playing or on its way: the offline and private screens, or a page whose channel stopped or was stopped. It waits while a channel plays or tunes, while a channel that could not be had says so, and while a menu is open and the viewer has touched the page in the last two minutes. A page opened with no passcode never reads `/config`, so it stays as it is until the viewer follows a link again.
- A page that was let in, or whose viewer had stopped their channel, reloads with nothing on: `reloadSite` in `site/src/api/config.ts` marks the tab, and the page that loads opens the channels drawer instead of starting the last channel. Any other page reloads as a new one does, and starts the last channel once the home server lets it in. The passcode, last channel, volume and favorites are in browser storage, so they survive the reload.
- A `/config` that cannot be read, or that names no version, leaves the page as it is. A Worker from before issue 369, such as one rolled back to, names Cloudflare's version id instead, which is never a page's build: a newer page reloads into that older site, and that page then keeps to the first version it read.

### Channel logos

Logos are the one piece of live data that reaches the screens without a prop. A React context, `Logos` in `site/src/ui/logos.ts`, holds a function that gives each channel's logo by its number: the image's address and whether it is dark, so that the page draws it white (D33). `Logo` in `site/src/ui/` reads it, and every screen draws a channel's logo through `Logo`. A context rather than props because some screens, the tuning screen among them, are given a channel's number and name but not the channel itself.

- `usePlayer` builds the function with `findLogos`, from the channels as last listed and the logo's address on the home server, passcode included (`logoUrl` in `shared/`). Without a passcode it finds no logos. `PlayerPage` and `PhonePage` provide it around the screen.
- The scene gallery provides its own, with made-up stand-in pictures from `site/src/dev/logos.ts`.
- Anything rendered without a provider, such as a unit test that leaves it out, finds no logos. It looks as it does for a channel with no logo: the drawer, the guide and the phone's lists show the channel's name in its logo's place, and the now playing line and the tuning screen leave the logo out.

The address still starts in `site/src/pages/`, so the screens fetch nothing themselves: the browser loads each image from the address it is given.

### Captions over the controls

The engine's captions sit near the bottom of the picture, where the chrome's bottom block and its shade are drawn while the controls show. There they move up above the block, and back down as it fades (issue 172).

- `Picture` still draws them from the `video` slot. Where the screen gives a `CaptionLayer` (`site/src/video/captionLayer.ts`), `CaptionBox` draws into it through a portal. The desktop and a phone held sideways draw that layer just over the chrome's shades, which would darken the words, and under the drawer, the guide and the chrome. It is the picture's size, so the words are sized and placed as on the picture, and it hides while another channel is tuned, as the picture does. It hides while the picture is stopped too, since the play button would lie over the words. Upright, nothing lies over the picture, so the captions stay on it.
- The chrome gives its bottom block to `placeBottom` only while the block is in sight: the controls show and the guide, or sideways the drawer, has not taken its place. `useCaptionLayer` measures how far up from the layer's bottom the block reaches, each time either changes size, and sets `--caption-lift` on the layer. `Picture.module.css` places the captions at whichever is higher, 7% up or clear of the block.

### A stopped picture

The page has no pause of its own, so the video engine starts a picture again when something else pauses it, as an iPhone does on the way out of its full screen player. Two pauses are left alone. The engine then reads `paused` with `held` set until the viewer starts the picture:

- **A pause made in picture in picture**: the window's own pause button, or closing the window with its ×, which pauses in Safari and in Chrome. On an iPhone the page counts as on screen for as long as the window is up, even with Safari in the background, so starting again would leave the sound playing with nothing to see (issue 383). The engine goes by where the browser says the picture is when the pause arrives, or was up to a second before, because the pause can arrive after the browser has said the window has gone.
- **A picture the engine could not start**: one the browser refused to start, or a stuck one that a step did not move (issue 242).

While the engine reads `held`, the page passes `paused` to `PlayerScreen`, as a prop of its own beside `presentation`. A pause the engine is about to undo is `paused` without `held`, so it shows nothing. The screen draws `Stopped` over the picture, a dimming with the `PlayButton`, and the chrome stays up and says "Paused" where it said "Live". Under the drawer or the guide, on a desktop and a phone held sideways, the button waits until the panel has gone. Pressing it asks `play`, which is `engine.resume()`. Any other press or key on the page starts the picture too, as it did before there was a button. A picture that starts again is behind by as long as it was stopped, and hls.js and viewer sync bring it back to the live moment as they do after any wait.

### Scene gallery

`site/src/dev/` renders every fixture scene through `PlayerScreen` in a desktop frame, in phone frames of 390 by 844 and 844 by 390, and in a small desktop window of 854 by 480. It includes the states the design does not draw: no signal, failed tune, an unavailable drawer row, empty favorites, a channel with no captions or one audio track, a caption while the controls show, channel number entry, and a first visit. Screen tickets are built and reviewed against it.

## Working in parallel

Tickets are cut by files, not by features, so that agents in separate worktrees never edit the same file.

- Wave 0 freezes the contract (ticket 6) and leaves a typed stub at the final path of every module: `server/core/*` from ticket 6, the server modules and routes from ticket 10, the screens and pages from ticket 9. A stub names the ticket that replaces it and throws "not implemented". The `start` and `stop` of the server modules are the exception: they do nothing, so that the server starts ([How the server is wired](#how-the-server-is-wired)).
- Later tickets fill their own files. Registration, wiring and barrels already exist, so nobody edits `server/http/app.ts`, `server/core/index.ts`, `PlayerScreen.tsx` or `PlayerPage.tsx` to plug themselves in.
- Ticket 5 installs every dependency and owns CI. Nobody else edits a `package.json` or the lockfile, apart from Dependabot's updates ([Dependency updates](#dependency-updates)).
- `shared/` is frozen once ticket 6 merges.
- Where two tickets must share a file, the later one waits: a ticket that overlaps work in flight is marked blocked by it and starts when it merges ("Chain tickets that share files" in `CLAUDE.md`).
- Docs are the exception: a ticket updates any Markdown doc or README that describes its own change, in the same pull request, even outside its files. Two tickets that touch the same doc meet at the rebase.

## Tests

- **Unit**: Vitest, with separate projects for `shared`, `server` and `site`. `server/core/` is tested on a fake clock with no I/O.
- **Server against the fake device**: `server/testing/` has a fake HDHomeRun, a fake guide endpoint and sample streams generated by ffmpeg at test time (interlaced MPEG-2 with captions and two audio tracks, and an H.264 variant). Its guide's logos point at the fake, which serves synthetic PNGs in their place. Tests can make tuners busy, give no signal, fail a tune and tune slowly. `startTestServer` in `server/testing/harness.ts` starts the whole server against the fake on a clock the test moves by hand, and keeps its log. CI installs ffmpeg and uses the x264 encoder.
- **End to end**: Playwright in Chromium and WebKit against the fake device, the real server and the built site.
- **Never in a test**: the real HDHomeRun, a broadcast recording, or Silicondust's servers (D22).
- **On the real device**: the three check tickets at the start, and the rehearsal (ticket 42) at the end. All of them run on Isaac's dev Mac, never on the server Mac (D28).

## Dependency updates

Dependabot proposes updates (`.github/dependabot.yml`), and Isaac merges them like any other pull request, once CI passes.

- **Version updates** come once a week, for the pnpm workspace and for the actions the workflows use, with a cap on how many are open at once. Each waits until its release is 7 days old (Dependabot's `cooldown`), so that a bad or hijacked release has time to be found first. Each package gets a pull request of its own. Packages are grouped only when one cannot move without the other, and a package added later that must move with another gets a group of its own there.
- **Security updates** are turned on in the repository's settings and are never held back: the cooldown, the schedule and the cap apply only to version updates. The one wait left is pnpm's own `minimumReleaseAge`, a day by default since pnpm 11. A release less than a day old, the fix itself or a package the new lockfile picks up beside it, can stop Dependabot writing the lockfile or fail the install in CI until it is a day old. The cooldown cannot cover those other packages, so a version update can stall the same way.
- **A patched package** (`patchedDependencies` in `pnpm-workspace.yaml`) is patched for one version, so Dependabot cannot update it alone: either no pull request appears, only an error on the repository's Dependabot page, or its install fails until the pull request also moves or drops the patch. Such an update is done by hand, with the patch.
- **The review comment**: every morning a scheduled task in Isaac's Claude project looks for open Dependabot pull requests it has not reviewed, reads each one, the package's release notes and how our code uses it, and posts its view of the update as a comment. A hidden marker in the comment names the versions reviewed, so a rebase is not reviewed again and a newer version is. Nothing in the repo runs it.

## Deploys

This project only develops the application (D28). Deploys run by themselves once CI passes on main (D34), and the site and the home server update separately:

- **The site** is deployed from GitHub Actions by a workflow that runs after CI and deploys only when CI passed on a push to main in this repository, never on a pull request (ticket 358). When a newer merge cancels an older one's CI run, only the newer commit is deployed. The Cloudflare token lives in the GitHub environment `production`, which accepts only main, so a workflow started from any other branch cannot reach it. The deploy does not wait for the home server.
- **The home server** runs under launchd on the server Mac, behind Caddy, with its settings in an environment file outside the repo. An updater, also under launchd, moves it to the newest commit on main that passed CI and restarts it only when nobody is watching (ticket 359). Isaac stops viewers himself when an update cannot wait.
- **Merges to main** need the "CI passed" check, through a ruleset Isaac turns on.

Because the two update at different times, a friend can have a new site against an old home server, or a page opened before a deploy against a new home server. Every version of each must keep working with the version of the other before and after it.

Isaac sets all of this up and runs it. An agent writes the workflow, the updater and their notes, and never deploys, starts or re-runs a deploy, or runs anything on the server Mac.

What the repo holds for him is files and notes: an example Caddyfile and launchd services in `ops/` and the steps in `docs/deploy.md` (ticket 37), and `docs/runbook.md` (ticket 42). The router, the port forward, DNS and keeping the Mac awake are his and are not covered by any ticket. No secret, token or home IP address goes into the repo.
