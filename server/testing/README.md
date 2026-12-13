# The fake HDHomeRun

What every automated test runs against instead of the real device, a broadcast recording or Silicondust's servers (D22). It answers as the real device did for ticket 1: `docs/findings/device.md` says what that was, and `fixtures/device/` holds the replies.

A test of the server itself starts the whole server against it: see [The whole server in a test](#the-whole-server-in-a-test).

## In a Vitest test

```ts
import { startFakeDevice, type FakeDevice } from "../testing";

let fake: FakeDevice;
beforeAll(async () => {
  fake = await startFakeDevice();
}, 120_000);
afterAll(() => fake.stop());
```

The first start on a machine makes the sample streams with ffmpeg, which takes a few seconds, hence the timeout. `stop()` closes every connection, so a stream that is still playing does not keep a test open.

Keep hold of a stream's `Response` for as long as the stream should stay open. Node closes the connection of a reply that nothing refers to any more, whenever it next collects garbage, and that frees the tuner in the middle of a test.

| Address           | What it is                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `fake.url`        | `discover.json`, `lineup.json`, `status.json`, `lineup_status.json`: the device's port 80 |
| `fake.streamUrl`  | `/auto/v<GuideNumber>` and `/tuner<n>/v<GuideNumber>`: the device's port 5004             |
| `fake.guideUrl`   | The guide, in place of `https://api.hdhomerun.com/api/xmltv`. Add `?DeviceAuth=` as usual |
| `fake.controlUrl` | The controls, for another process                                                         |

The guide the fake sends has each channel's `<icon>` moved from `https://img.hdhomerun.com/channels/` to `/channels/` on the fake itself, so the server fetches its logos from the fake and no test fetches a real one. The fake serves the synthetic PNGs in `fixtures/device/logos/` there, which give five channels a logo: 4.1 and 104.1 a light one, 11.2 a dark one, 27.5 and 29.6 a light palette one. 2.1's shows nothing, so the server keeps no logo for it. Any other name is a 404. `setLogo` changes what a name serves, until `reset()`. `fixtures/device/README.md` says what each PNG is. The server fetches logos after the guide, so a whole-server test that needs one waits for it in `runtime.state.guide.logos` or in `/channels`.

Both ports are free ports on `127.0.0.1`, so the stream port is not 5004. The real device's streams are at its own address on port 5004; whatever talks to the fake needs to be told the stream address as well as the device's.

## The whole server in a test

`startTestServer()` in `harness.ts` runs the real `startServer` of `server/index.ts` against a fake device of its own, on a clock the test moves by hand, and keeps what the server logs.

```ts
import { errorStatus, routes } from "@discord-tv/shared";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  startTestServer,
  TEST_PASSCODE,
  type TestServer,
} from "../testing/harness";

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
}, 120_000);
afterAll(() => server.stop());

test("each part, once", async () => {
  // As the page asks: from the site's origin, with the passcode.
  const asked = await server.fetch(routes.channels);
  expect(asked.headers.get("Access-Control-Allow-Origin")).toBe(
    server.config.siteOrigin,
  );

  // The fake device's controls, as listed below.
  server.fake.useAtHome("5.1");

  // Two hours pass at once, and every session tick on the way runs.
  server.clock.advance(2 * 60 * 60 * 1000);

  // `passcode: null` sends none, and a string sends that one.
  const refused = await server.fetch(routes.channels, { passcode: null });
  expect(refused.status).toBe(errorStatus.unauthorized);

  // Every line logged so far, read back. Their times are the fake clock's.
  expect(server.logEntries().at(-1)).toMatchObject({
    event: "request",
    status: errorStatus.unauthorized,
    time: new Date(server.clock.now()).toISOString(),
  });
  expect(server.logs.join("\n")).not.toContain(TEST_PASSCODE);
});
```

| On the test server  | What it is                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `fetch(path, init)` | A request from the site's origin with the passcode in the header, unless `passcode` says otherwise |
| `fake`              | The fake device it talks to, with every control below                                              |
| `clock`             | The `FakeClock` the server runs on                                                                 |
| `logs`              | Every line logged so far, one JSON object a line                                                   |
| `logEntries()`      | The same lines, read back as objects                                                               |
| `runtime`           | The server's own runtime: `runtime.state`, `runtime.events`                                        |
| `config`            | The settings it started with                                                                       |
| `url`               | Where it listens, such as `http://127.0.0.1:51234`                                                 |
| `stop()`            | Stops the server and the fake, and deletes the temp folder it made                                 |

The test settings are the fake's three addresses, a free port on `127.0.0.1`, the x264 encoder, a temp folder of its own for the HLS files and the guide cache, `http://site.test` as the site's origin and `TEST_PASSCODE` as the passcode. `startTestServer({ config })` replaces any of them. Its keys are those of `Config` in `server/config.ts`, not the names in the environment:

```ts
server = await startTestServer({ config: { segmentSeconds: 1 } });
```

Each key given replaces the whole setting. `sessions` is one setting, so it is given with all four of its durations. A folder the test names itself, as `hlsDir` or `guideCacheDir`, is the test's to delete.

`startTestServer`, `FakeClock` and `captureLog` are imported from their own files, `harness.ts`, `fake-clock.ts` and `capture-log.ts`. `../testing` exports the fake device, the fixtures, the samples, the probes and the two helpers below that need no server.

### Putting channels on

| Helper                   | Where        | What it gives                                                                                  |
| ------------------------ | ------------ | ---------------------------------------------------------------------------------------------- |
| `startQuickServer()`     | `harness.ts` | A test server with segments of one second: a picture is ready in about 3 seconds rather than 6 |
| `quickChannels(server)`  | `harness.ts` | The device's channels whose sample starts soonest, the MPEG-2 ones, as the server lists them   |
| `tunersInUse(fake)`      | `../testing` | The channels the fake device has a tuner on, as its `status.json` says                         |
| `ffmpegsWriting(folder)` | `../testing` | Every process whose command names the folder, with its `pid` and `command`, on Linux and macOS |

`startQuickServer` takes what `startTestServer` takes. `ffmpegsWriting(server.config.hlsDir)` is every ffmpeg of one server. A test that starts a server of its own stops it as soon as it is over, or its ffmpegs keep working beside the tests still running:

```ts
test("puts a channel on", async ({ onTestFinished }) => {
  const server = await startQuickServer();
  onTestFinished(() => server.stop());
  const [channel = ""] = quickChannels(server);
  // ...
});
```

### Reading the event stream, and waiting

| Helper                                     | Where             | What it does                                                                                                                              |
| ------------------------------------------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `readEventStream(response)`                | `event-stream.ts` | Reads the answer to `GET /events` as a page does: `event()`, `raw()`, `close()`                                                           |
| `soon(check)`                              | `wait.ts`         | `vi.waitFor` with 10 seconds, for what ffmpeg or the fake device does on the real clock                                                   |
| `pollerReadsUntil(clock, until, advance?)` | `wait.ts`         | Moves the server's clock one status reading at a time, waiting for each reading, until `until` passes or comes, for up to 10 real seconds |

They use Vitest's `expect` and `vi`, so they are imported from their own files and only a test can use them. `event()` is the next event, with keep-alive comments skipped, and `raw()` the next thing sent exactly as sent, a comment included. Each checks what it reads: nothing sent names a tuner, a session or an address, and an event is one line of data holding one of the contract's events and nothing more. Keep hold of the stream until the test is over, and `close()` it then, as a page that goes away does.

The poller reads the device's status only when the server's clock moves, so a test waits for a tuner taken or freed at home with `pollerReadsUntil`. One move is not always enough: the poller reads again only once its last reading is over, and believes a tuner taken at home the second time it sees it. After each move it waits for the reading the move started with `clock.settled()`. `until` is a check, retried until it passes, or a promise, such as `stream.event()`, whose value it returns once it comes. `advance` moves `clock`: `clock.advance` unless the test gives a function of its own that moves the clock and sends heartbeats on the way. It runs outside the check, so a request it makes is never retried.

```ts
const stream = readEventStream(await server.fetch(routes.events));
onTestFinished(() => stream.close());
expect(await stream.event()).toMatchObject({ type: "snapshot" });

const tuner = server.fake.useAtHome(channel);
expect(await pollerReadsUntil(server.clock, stream.event())).toMatchObject({
  type: "availability",
});

server.fake.releaseAtHome(tuner);
await pollerReadsUntil(server.clock, () =>
  expect(server.runtime.state.tuners.home).toEqual([]),
);
```

### The fake clock

`FakeClock` in `fake-clock.ts` is the server's `Clock` (`server/runtime.ts`), and it moves only when a test calls `advance(ms)`. Every task that comes due on the way runs at its own moment and in order, a task set by one that ran included. `pending` is how many tasks still wait.

- It moves only what the server set through `runtime.clock.setTimeout`: a moment in the server's own time. The session tick is one today, and it checks the idle timeout, so `advance` is what makes sessions expire. When the lineup is next read, when the poller next asks and when the next guide download is due are others. How long the server waits for the device or ffmpeg is on the real clock and is not moved: `device.discover()` gives the device 10 real seconds to answer, and the limits on a tune and on ffmpeg's first segments or stopping will be real seconds too. What time it is always comes from `clock.now()`.
- `advance` does not wait for what a task starts and does not finish, such as a read from the fake device. `await clock.settled()` waits until all of it is over, without the test knowing which reads there were: the lineup refresh, the status poller's reading and the guide download (with the logos it fetches) each return their read's promise from their task for this. It does not cover the first reads a `start` makes on its own, such as the poller's first reading of the status. Wait for it after a move whose reads a later test could otherwise see land. It rejects if a task's work fails.
- ffmpeg and the fake device follow the real clock. The fake clock starts at the real time, unless `new FakeClock(startAt)` says otherwise, so their times still make sense beside it. Once a test has moved the clock, the server's time runs ahead of the times ffmpeg writes in its playlists by as much. `startTestServer({ clock })` takes one made that way.

### The captured log

`server.logs` holds the lines as the server wrote them, and `server.logEntries()` the same lines read back. A test that needs a log and no server, of one module or of the runtime, makes its own with `captureLog(clock)` in `capture-log.ts`:

```ts
import { captureLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";

const clock = new FakeClock();
const { log, lines, entries } = captureLog(clock);
```

`log` is the `Logger` to hand to the code under test, `lines` the lines as written and `entries()` the same lines read back as objects. Nothing is printed.

### The server as its own process

A test of what only `pnpm start` does, such as reading its settings from the environment, stopping on a signal or loading `instrument.ts`, runs `index.ts` as a process of its own with `startHomeServer()` in `home-server.ts`. It is slower than `startTestServer` and has no fake clock, so use it only for those.

```ts
import { startHomeServer } from "../testing/home-server";

const server = await startHomeServer({
  fake,
  instrument: true,
  env: { SENTRY_DSN: sink.dsn },
  waitFor: ["guide_download_failed"],
});
onTestFinished(() => server.stop());
```

It takes the same test settings as `startTestServer`, from `testSettings()` in `harness.ts`, given as the environment, on a fake device the test started, and resolves once the server has logged `listening` and every event in `waitFor`. `env` replaces any setting by its name in the environment. Nothing else of the test's environment reaches it but `PATH`. It rejects, with what the server said and nothing left running, if the server stops first or takes over 20 seconds, and tries once more on another port if the one it picked was taken in the meantime.

| On the process | What it is                                                                         |
| -------------- | ---------------------------------------------------------------------------------- |
| `listening`    | Its `listening` line, read back                                                    |
| `url`          | Where it listens, from that line                                                   |
| `entries`      | Every line it has logged so far, read back as it comes so the pipe never fills     |
| `said()`       | What it has written to stderr                                                      |
| `exited`       | Its exit code once it stops                                                        |
| `stop(signal)` | Sends `SIGTERM`, or `signal`, unless it has stopped, waits, and deletes its folder |

`spawnHomeServer(env, { instrument })` starts it with those settings and no others, and leaves its output to the test, for a start that is meant to fail.

## From another process

The end to end tests cannot import server code, so they run the fake as a process:

```sh
cd server && node --import tsx testing/main.ts
```

It prints one line of JSON with the four addresses above and stops on SIGINT or SIGTERM. Start it with `node` as shown: behind `pnpm exec` the signal may never reach it. `--port` and `--stream-port` fix the ports. `--guide-time` starts the guide at a time of its own, as `setGuideTime` does, and `reset` keeps it: `--guide-time "$(date -u +%FT%TZ)"` gives a guide that is on now, whatever the date.

Every control below is also a `POST` to `controlUrl`, with the control's name and arguments as JSON:

```ts
await fetch(controlUrl, {
  method: "POST",
  body: JSON.stringify({ call: "useAtHome", args: ["5.1"] }),
}); // 200 {"result":"tuner2"}, or 400 {"error":"..."}
```

## Controls

| Control                                          | What it does                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `useAtHome(channel, { tuner, targetIp })`        | Takes a tuner the way the HDHomeRun app at home does, and returns its name. Four leave no tuner free |
| `releaseAtHome(tuner)`                           | Frees it                                                                                             |
| `setReception(channel, reception)`               | What the channel does when asked for: see below                                                      |
| `setTiming({ tuneMs, noSignalMs, protectedMs })` | How long replies take. A long `tuneMs` is a slow tune                                                |
| `removeChannel(channel)`                         | Takes a channel out of the lineup                                                                    |
| `setUnresponsive(true)`                          | The device accepts connections and answers no new request. The guide and the controls still answer   |
| `rotateDeviceAuth()`                             | Changes `DeviceAuth` and returns the new one. The guide refuses the old one                          |
| `setGuideFailing(true)`                          | The guide answers 500                                                                                |
| `setGuideTime(time)`                             | Moves the guide's four hours so they read as if downloaded at `time`                                 |
| `guideRequests()`                                | Every guide download so far, with the `DeviceAuth` it carried and the status it got                  |
| `setLogo(name, picture)`                         | Serves the synthetic logo `picture`, such as `US91694`, as `name`. `null` makes it a 404             |
| `logoRequests()`                                 | The path of every logo asked for so far, such as `/channels/US19616.png`, a 404 included             |
| `tuners()`                                       | What `status.json` says now                                                                          |
| `reset()`                                        | Undoes all of the above, the guide back to its start time. Streams that are playing keep playing     |

All four tuners are in use when four streams are open, or four tuners are taken at home, or any mix. The next stream request then gets `805 All Tuners In Use` at once.

| Reception     | The reply to a stream request                                |
| ------------- | ------------------------------------------------------------ |
| `ok`          | 200 and the stream, after `tuneMs`                           |
| `no-signal`   | 503 `807 No Video Data`, after `noSignalMs`                  |
| `tune-failed` | 503 `806 Tune Failed`, after `tuneMs`                        |
| `dropped`     | The connection closes with no reply, after `tuneMs`          |
| `silent`      | No reply at all. The tuner is held until the client gives up |

The last three are the three ways a tune fails: a reply that is neither 200, 805 nor 807, a dropped connection, and a timeout.

Replies come quickly: 20 ms to tune, 200 ms for no signal and 80 ms for a protected channel. The real device takes 350 ms, 10 seconds and 3.9 seconds. `setTiming` changes them.

## What it copies from the real device

- The JSON replies are the fixtures byte for byte, apart from `URL`, `BaseURL` and `LineupURL`, which carry the fake's addresses under the name it was asked by.
- Status, headers and empty bodies of every stream reply in `fixtures/device/responses.json`, including `X-HDHomeRun-Resource` on a stream that plays.
- A tuner is taken from the moment a stream is asked for. Until the device replies, `status.json` shows it with zero quality and the client's address, and a channel with no signal holds it for the whole wait.
- Tuners are not handed out lowest first: a fresh fake gives tuner2, tuner3, tuner0, tuner1.
- The three protected channels (104.1, 123.1, 149.1) answer `811 Content Protection Required`.
- The guide reuses one `id` for two channels, and is sent gzipped.

## What is the fake's own

- Signal numbers in `status.json` are the same for every channel.
- `806 Tune Failed` is in Silicondust's list of errors but ticket 1 never saw it. Its reply is shaped like the other errors.
- A wrong or missing `DeviceAuth` gets a 403 from the guide. Silicondust's own answer was not captured.
- The two ATSC 3.0 channels without protection (133.1, 149.2) play as HEVC on the real device. There is no HEVC sample, the server never asks for them, and the fake answers 501.
- Tuning by frequency (`/auto/ch<frequency>-<program>`) is not there, and is a 404.

## The sample streams

`ensureSamples()` makes two transport streams with ffmpeg, keeps them in the temp folder and returns their paths. No recording is in the repository.

| Sample  | Played for      | Contents                                                                                                           |
| ------- | --------------- | ------------------------------------------------------------------------------------------------------------------ |
| `mpeg2` | MPEG-2 channels | Interlaced MPEG-2, 704 by 480, with closed captions and two AC-3 tracks: English (a 440 Hz tone), Spanish (880 Hz) |
| `h264`  | H.264 channels  | H.264, 640 by 360, one AC-3 track (660 Hz), no captions                                                            |

Both are 32.032 seconds long, which is a whole number of pictures and of AC-3 frames. The fake plays a sample round and round as one stream that never ends: timestamps keep counting up and nothing marks the join. It sends at the speed the stream plays, as a tuner does.

The captions read `TEST CAPTION 00`, `TEST CAPTION 01` and so on, one line a second, in roll-up style on CC1. `captionLine(n)` gives the text of line `n`.

ffmpeg cannot write captions into pictures that never had any. `captions.ts` adds them to ffmpeg's own video as the standard ATSC caption data, and ffmpeg carries them from there like any broadcast's.
