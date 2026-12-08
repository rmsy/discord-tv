# The fake HDHomeRun

What every automated test runs against instead of the real device, a broadcast recording or Silicondust's servers (D22). It answers as the real device did for ticket 1: `docs/findings/device.md` says what that was, and `fixtures/device/` holds the replies.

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

Both ports are free ports on `127.0.0.1`, so the stream port is not 5004. The real device's streams are at its own address on port 5004; whatever talks to the fake needs to be told the stream address as well as the device's.

## From another process

The end to end tests cannot import server code, so they run the fake as a process:

```sh
cd server && node --import tsx testing/main.ts
```

It prints one line of JSON with the four addresses above and stops on SIGINT or SIGTERM. Start it with `node` as shown: behind `pnpm exec` the signal may never reach it. `--port` and `--stream-port` fix the ports.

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
| `tuners()`                                       | What `status.json` says now                                                                          |
| `reset()`                                        | Undoes all of the above. Streams that are playing keep playing                                       |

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
