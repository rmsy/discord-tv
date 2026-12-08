# Findings: the HDHomeRun

Ticket 1. What the real device does, read late on December 7, 2026 (05:35 to 05:50 UTC on December 8) from the Mac Isaac works on, over Wi-Fi on the home network. The device is an HDHomeRun FLEX 4K, model HDFX-4K, firmware 20261204, with 4 tuners.

Every reply quoted here is saved, redacted, in `server/testing/fixtures/device/`. The file is named beside each quote.

## The short version

- The device never shares a tuner. A fifth request gets `503` with `X-HDHomeRun-Error: 805 All Tuners In Use`, even for a channel one of the four tuners is already on.
- Every successful stream reply names its tuner in an `X-HDHomeRun-Resource` header. That header is how the server knows which tuners are its own. A viewer in the HDHomeRun app looks the same as the server in `status.json` except for `TargetIP`.
- A channel with no signal answers `503` with `807 No Video Data`, always 10.0 seconds after the request.
- A stream starts in about 0.35 seconds.
- The free guide reached about two days ahead, not three. Its `<lcn>` is the `GuideNumber`.
- **The lineup has eight unnamed channels, not one. 85 channels are shown to friends, not 92.**

## Answers

### What `status.json` returns for a tuner in use

An idle tuner is `{"Resource":"tuner0"}` and nothing else (`status-idle.json`). A tuner in use (`status-one-in-use.json`, and `status-all-in-use.json` for four):

```json
{"Resource":"tuner2","VctNumber":"2.1","VctName":"KDTN-DT","Frequency":563000000,"SignalStrengthPercent":52,"SignalQualityPercent":66,"SymbolQualityPercent":100,"TargetIP":"192.0.2.10","NetworkRate":11825152}
```

| Field | Type | Notes |
| --- | --- | --- |
| `Resource` | string | `tuner0` to `tuner3`. Always present, always all four, in order. |
| `VctNumber` | string | The `GuideNumber`. **Absent** when the tuner was tuned by frequency instead of by channel number. |
| `VctName` | string | The `GuideName`. Absent with `VctNumber`. |
| `Frequency` | number | Hz. |
| `SignalStrengthPercent` | number | 49 to 59 on the channels tried. Not zero when there is no usable signal (see the table under "No signal"). |
| `SignalQualityPercent` | number | Not in the community's list. 0 until the tuner locks, and 0 for the whole attempt when there is no signal. |
| `SymbolQualityPercent` | number | 100 on a settled stream. 0 for the first second or two after a tune, even when data is already flowing (`status-just-tuned.json`). |
| `TargetIP` | string | The client's address with no port. IPv4 is bare. IPv6 is in brackets (`status-ipv6-client.json`), which is how a client that reached the device by its `.local` name over IPv6 showed up. |
| `NetworkRate` | number | Bits per second at that instant. It swings between 0.3 and 14 million on a steady stream, so it is no measure of health. 0 right after a tune and during a failed attempt. |

There is no program number, no client name, and no field that says who opened the tuner.

"In use" must mean "has any field besides `Resource`". A test on `VctNumber` misses a tuner that was tuned by frequency.

Tuners are not handed out lowest first. Four requests in a row got tuner2, tuner3, tuner0 and tuner1; a later first request got tuner0.

A tuner is idle in `status.json` within 0.05 seconds of its connection closing.

`lineup_status.json` and `discover.json` do not change while tuners are in use.

### A fifth request while all four tuners are busy

As the official guide says. The reply comes in 0.02 seconds and has no body (`responses.json`):

```
HTTP/1.1 503 Service Unavailable
Server: HDHomeRun/1.0
Connection: close
Content-Length: 0
Cache-Control: no-cache
X-HDHomeRun-Error: 805 All Tuners In Use
```

The reply is the same for a channel nobody is on and for a channel one of the four tuners is already playing, so the device never shares and T1 has to be done by the server.

Asking for a named tuner that is busy (`/tuner0/v13.1`) gives the same reply with `804 Tuner In Use`. The server uses `/auto/`, so it should never see 804.

### Someone watching in the HDHomeRun app

Isaac played 5.1 in the HDHomeRun app on his iPhone. In `status.json` (`status-app-viewer.json`):

```json
{"Resource":"tuner2","VctNumber":"5.1","VctName":"KXAS-HD","Frequency":533000000,"SignalStrengthPercent":54,"SignalQualityPercent":77,"SymbolQualityPercent":100,"TargetIP":"192.0.2.20","NetworkRate":1214720}
```

It has exactly the fields of a tuner the server opened. The only difference is that `TargetIP` is the phone's address.

What tells the app's tuner from the server's own is the tuner name the device gave the server. Every successful stream reply carries `X-HDHomeRun-Resource: tuner2`. The server records it for each stream it holds, and any other tuner in use belongs to someone at home.

`TargetIP` is a weaker second signal. It fails if the app runs on the server Mac itself, and the server's own address can appear as IPv4 or as bracketed IPv6.

One gap to design for: a tuner is in use in `status.json` from the moment the device assigns it, but the server learns its name only when the reply arrives. That is about 0.35 seconds for a good channel. For a channel with no signal it is the whole 10 seconds, and the 807 reply never names the tuner at all. During that time the tuner shows the requested channel's `VctNumber` and the server's `TargetIP` (`status-no-signal-attempt.json`, `status-just-tuned.json`). So for each request the server is waiting on, one unrecorded tuner on that channel is the server's own, not one taken at home. Where two tuners fit, as when someone at home opens the same channel in that moment, the one with the server's `TargetIP` is the server's and the other is taken at home.

The app had stopped before its tuner could be read with the lower level `hdhomerun_config` tool. For the server's own stream that tool shows only the client's address again.

### No signal, and a tune that fails

All error replies have `Content-Length: 0`, no body and `Connection: close`. What differs is the status, the `X-HDHomeRun-Error` header and how long the device takes (`responses.json`).

| Case | Request | Reply | `X-HDHomeRun-Error` | Seconds to reply |
| --- | --- | --- | --- | --- |
| No signal on a lineup channel (8.1 that night) | `/auto/v8.1` | 503 | `807 No Video Data` | 10.01 (five tries, 10.011 to 10.013) |
| No signal, a frequency nobody broadcasts on | `/auto/ch479000000-3` | 503 | `807 No Video Data` | 10.01 |
| Wrong program: a real frequency, a program it does not carry | `/auto/ch563000000-999` | 503 | `807 No Video Data` | 10.01 |
| A channel number not in the lineup | `/auto/v999.9` | 404 | `801 Unknown Channel` | 0.01 |
| A protected channel (104.1) | `/auto/v104.1` | 503 | `811 Content Protection Required` | 3.9 |
| A path the device does not understand | `/auto/nonsense`, `/tuner9/v2.1` | 404 | none | 0.01 |

Suggested mapping to the contract's codes, by the error code alone:

- `805`: all tuners busy.
- `807`: no signal.
- Tune failed, for all of these: any other reply that is not a 200, a dropped connection, a timeout.

The status cannot be used for this, because 805, 807 and 811 are all 503.

The device does not itself tell "no signal" from "signal, but no picture": the wrong program case is also 807 after 10 seconds. The server never makes that request, since it tunes by channel number, so the mapping above ignores it. Should it ever matter, `status.json` read during the 10 seconds differs (`status-no-signal-attempt.json`, `status-empty-frequency-attempt.json`, `status-wrong-program-attempt.json`):

| Attempt | `SignalStrengthPercent` | `SignalQualityPercent` | `SymbolQualityPercent` | `NetworkRate` |
| --- | --- | --- | --- | --- |
| 8.1, no usable signal | 54 | 0 | 0 | 0 |
| Empty frequency | 17 | 0 | 0 | 0 |
| Real frequency, wrong program | 50 | 67 | 100 | 0 |

A failed attempt holds a tuner for its whole 10 seconds. The tuner is free again as soon as the device replies.

8.1 (WFAA on VHF, 183 MHz) really had no usable signal that night. 8.8 is the same station on UHF and plays. A lineup channel with no signal is an ordinary thing, not an edge case.

### One guide download

One request, at 05:44:10 UTC on December 8, with a `DeviceAuth` read from `discover.json` a moment before, sent with `curl --compressed` because Silicondust requires a client that accepts gzip. `guide.xml` is that reply cut down to six channels and four hours, and `responses.json` has its headers. The six include two shared `id` pairs and a name that differs in case.

- **Reply**: 200, `Content-Type: application/xml; charset="utf-8"`, `Content-Encoding: gzip`, `Cache-Control: max-age=86400, max-age=1800`.
- **Size**: 477,289 bytes on the wire, 4,011,175 bytes unpacked, 0.9 seconds.
- **Contents**: 89 `<channel>` entries, then 5,071 `<programme>` entries.
- **Days**: each channel starts with the programme on air at the time of the download and runs for 48 to 55 hours after it. Nothing reached a third day ahead. This is one sample.
- **Times**: `start="20261208053000 +0000"`. Every time in the file is UTC. No gaps and no overlaps within a channel.

How channels map to `GuideNumber`:

- Every `<channel>` has exactly one `<lcn>`, and it equals the lineup's `GuideNumber` as a string (`<lcn>23.4</lcn>`). Match on that.
- Programmes point at the channel's `id` (`channel="US19616.hdhomerun.com"`), not at the number. So the path is `GuideNumber` to `<lcn>` to `id` to programmes.
- **An `id` is not unique to a channel.** 84 ids serve 89 channels. Five pairs share one: 4.1 and 104.1, 23.1 and 123.1, 33.1 and 133.1, 49.1 and 149.1, and two regular channels, 27.5 and 29.6. Each pair's programmes appear once. A parser that keys channels by `id` loses one of each pair.
- Do not match on names. In 33 of the 89 entries the `<display-name>` differs from the lineup's `GuideName` in letter case (`StartTV` is `STARTTV`), and names are not unique.
- Nine lineup channels have no guide entry: 55.12 and the eight unnamed channels. All five ATSC 3.0 channels do have one.

Every programme has one `<title>`, a `<language>`, a `<series-id>` and an `<episode-num system="dd_progid">`. 98% have a `<desc>`, 53% a `<sub-title>`. Also seen: `<category>`, `<icon>`, `<date>`, `<previously-shown>`, `<new>`, `<live>`, `<video>`, `<star-rating>`, and `<episode-num>` in the `onscreen` (`S01E29`) and `xmltv_ns` systems.

`DeviceAuth` is 24 characters of letters, digits and `-`. It did not change over the 15 minutes of this check. Silicondust's documentation says it changes regularly and must be read fresh for each download.

### From a stream request to the first bytes

27 tunes across nine channels, three each, one at a time, timed from opening the connection to the first bytes of video: 0.30 seconds at the fastest, 0.35 at the median, 0.46 at the slowest.

The headers and the first bytes nearly always arrive together, within 5 ms; twice the bytes followed 0.1 seconds later. The three H.264 channels take the same time as the MPEG-2 ones. This was over Wi-Fi.

For scale: the MPEG-2 channels tried ran at 8 to 15 Mbit/s, the H.264 channels at about 1 Mbit/s.

A stream reply (`responses.json`):

```
HTTP/1.1 200 OK
Server: HDHomeRun/1.0
Connection: close
Content-Type: video/mpeg
Cache-Control: no-cache
Access-Control-Allow-Origin: *
transferMode.dlna.org: Streaming
Date: Tue, 08 Dec 2026 05:37:37 GMT
X-HDHomeRun-Resource: tuner2
```

There is no `Content-Length` and no chunked encoding. The body is a raw MPEG transport stream that runs until the client disconnects.

### The lineup

`lineup.json` and `lineup-show-all-tuning.json`. A first read of the lineup earlier on December 7, before this ticket, is where D7 and the tickets took their numbers from. It holds, with two corrections.

Confirmed:

- 98 channels. The plain and `show=all` lineups hold the same 98.
- `DRM: 1` on three: 104.1, 123.1 and 149.1. All three are ATSC 3.0.
- `Modulation: "atsc3"` on five: 104.1, 123.1, 133.1, 149.1 and 149.2. Only with `?tuning`.
- Four channels in H.264 with AC-3: 23.4, 23.5, 23.6 and 5007.
- No `Tags` field and no ATSC 3.0 flag on any channel. The fields are `GuideNumber`, `GuideName`, `VideoCodec`, `AudioCodec`, `HD`, `DRM` and `URL`.

Corrected:

- **Eight channels are named "Unknown", 5000 to 5007, not one.** Seven are MPEG-2 and one is H.264.
- **85 channels are shown, not 92.** 98, less 5 ATSC 3.0, less 8 unnamed. That is 82 in MPEG-2 and 3 in H.264.

By codec and modulation: 89 are MPEG-2 with AC-3 on `8vsb`, 4 are H.264 with AC-3 on `8vsb`, 5 are HEVC on `atsc3`.

Fields are left out, never zero or null:

- `HD` is `1` on 31 channels and absent on the other 67.
- `DRM` is `1` on 3 channels and absent on the other 95.
- 149.2 has no `AudioCodec` and no `TransportStreamID`.
- With `?tuning` each channel adds `Modulation`, `Frequency`, `ProgramNumber` and `TransportStreamID`, and the ATSC 3.0 ones add `PLPConfig`.

Other things the channel model has to live with:

- `GuideNumber` comes in three shapes: `2.1`, `55.12` and `5007` (no dot).
- `GuideName` is not unique. "ShopLC" is 8.5 and 23.5, "Crime" is 8.3 and 8.9. Names contain `*`, `!`, `+` and `.`.
- `URL`, `BaseURL` and `LineupURL` follow how the device was asked. Asked by name they read `http://hdhr-<DeviceID>.local:5004/auto/v2.1`; asked by address they carry the address. A stream address is always `http://<device>:5004/auto/v<GuideNumber>`, so the server can build it from the device address it is configured with and need not follow `URL`.
- An ATSC 3.0 channel without DRM (133.1) does stream: `200` after 2.5 seconds with `Content-Type: video/mpeg;codecs="hev1"`. It stays hidden (D26).

The JSON endpoints all reply `Content-Type: application/json; charset="utf-8"`, `Connection: close` and `Access-Control-Allow-Origin: *`. `discover.json` and `status.json` carry a `Content-Length`; the lineup and `lineup_status.json` do not.

## Later tickets these findings change

**#6 Contract**

- The lineup fixture shows 85 channels, not 92 (#44).
- Device schemas make `HD`, `DRM`, `AudioCodec`, `TransportStreamID`, `VctNumber` and `VctName` optional, and include `SignalQualityPercent` and `NetworkRate`.
- The guide fixtures cover about two days ahead, not three (#45).
- Error codes as planned. The device gives no separate reply for no signal and for a tune that fails; see the mapping above.

**#7 Fake device**

- Serve these fixtures byte for byte, except `URL`, `BaseURL` and `LineupURL`. The real device writes those from the address it was asked on, and the fixtures hold a placeholder name that resolves nowhere. The fake writes its own address into them.
- Successful stream replies carry `X-HDHomeRun-Resource`. Tuners are not handed out in order.
- Errors are an empty body with `X-HDHomeRun-Error`: 805 at once, 807 after a delay that is 10 seconds on the real device and settable in tests, 801 as a 404.
- A tuner in a failed attempt shows in `status.json` with zero quality for the whole delay.
- The guide endpoint reuses one `id` for two channels.

**#11 Lineup filter**

- 98 in, 85 out. Eight channels are named "Unknown" (5000 to 5007), not one.
- `DRM` and `HD` are absent when not set.
- Sorting has to handle `5007` and `55.12`.

**#12 Tuner allocator**

- Nothing in its rules. One fact to keep in mind: a tune that is pending already occupies a tuner on the device, for up to 10 seconds, even if it then fails.

**#15 Guide**

- Match on `<lcn>`. Map one `id` to many channels.
- Expect about two days ahead at download, and a day less just before the next one, so the guide sheet cannot promise three days (#45).
- Times are UTC. Accept gzip. About 4 MB unpacked.

**#16 Device client**

- Return the `X-HDHomeRun-Resource` value with the stream.
- Build the stream address from the configured device address and the `GuideNumber`. Do not follow the lineup's `URL`.
- Map errors by the `X-HDHomeRun-Error` code, not the status.
- The stream timeout must be longer than the device's own 10 seconds.
- "In use" in `status.json` is any field besides `Resource`. `TargetIP` may be bracketed IPv6.

**#17 Transcode supervisor**

- The device answers a dead channel in 10.0 seconds, so the bound on "not coming" is at least that plus ffmpeg's start.
- A good channel delivers bytes in under half a second, so nearly all of the time to first picture is ffmpeg's.

**#31 Events and status poller**

- Tell home tuners from the server's by the tuner names from `X-HDHomeRun-Resource`.
- A tuner the server has asked for is in `status.json` before the server knows its name, and for a tune that fails it never learns it. See "Someone watching in the HDHomeRun app" for the rule.
- A tuner frees in `status.json` within 0.05 seconds, so the poll interval alone decides how fast a freed tuner is noticed.

**#20 Channel drawer, #21 Guide peek sheet, #26 Phone layouts, #29 Routes: channels and guide**

- Their text says "the 92 channel fixture" (#20, #21, #29) and "three days" or "three day tabs" (#21, #26, #29). The fixture has 85 channels and the guide about two days. See #44 and #45.

**Follow-up issues**

- #44: `docs/requirements.md` says "92 shown" in D7, and #6, #11, #20, #21 and #29 repeat 92 or "the one called Unknown at 5007". They should read 85 and eight.
- #45: C2, #6, #15, #21, #26 and #29 assume a three day guide. This download held about two days, and what the guide sheet offers is Isaac's to decide.
