# Device fixtures

What the real HDHomeRun returned for ticket 1. `docs/findings/device.md` says what each reply means. The fake device (ticket 7) reproduces these shapes.

Every file except `responses.json` and `guide.xml` is the device's own bytes with only the redactions below: one line, no trailing newline. Parse them, but do not reformat them.

| File | Request | State of the device |
| --- | --- | --- |
| `discover.json` | `GET /discover.json` | Any |
| `lineup.json` | `GET /lineup.json` | Any |
| `lineup-show-all-tuning.json` | `GET /lineup.json?show=all&tuning` | Any |
| `lineup_status.json` | `GET /lineup_status.json` | Any |
| `status-idle.json` | `GET /status.json` | No tuner in use |
| `status-one-in-use.json` | `GET /status.json` | The server holds one tuner |
| `status-all-in-use.json` | `GET /status.json` | The server holds all four |
| `status-app-viewer.json` | `GET /status.json` | An iPhone at home watches 5.1 in the HDHomeRun app |
| `status-just-tuned.json` | `GET /status.json` | Two tuners moments after their tunes: the app viewer within two seconds of starting, the server's within one |
| `status-ipv6-client.json` | `GET /status.json` | Two tuners held by a client that connected over IPv6 |
| `status-no-signal-attempt.json` | `GET /status.json` | 5 seconds into a request for 8.1, which had no usable signal |
| `status-empty-frequency-attempt.json` | `GET /status.json` | 5 seconds into a request for a frequency nobody broadcasts on |
| `status-wrong-program-attempt.json` | `GET /status.json` | 5 seconds into a request for a real frequency and a program it does not carry |

Two files are not raw captures:

- `responses.json` is written by hand from the captures. It gives the status, headers and timing of each kind of stream reply on port 5004, the headers the JSON endpoints share, and the headers of the guide reply.
- `guide.xml` is Silicondust's reply to `GET https://api.hdhomerun.com/api/xmltv?DeviceAuth=…`, cut down to six channels and the first four hours. The text of what remains is untouched. The fake sends it with each channel's `<icon>` moved from `https://img.hdhomerun.com/channels/` to `/channels/` on the fake itself, so no test fetches a real logo.

## Logos

`logos/` holds the logos the fake serves at `/channels/<name>.png` in place of Silicondust's. They are synthetic, made for the tests, not copies of the real ones: no real logo is kept in the repo (`docs/findings/logos.md`). Each is a 360 by 270 PNG, the shape of the real ones, with a clear background.

| File | Channels | What it is |
| --- | --- | --- |
| `US19616.png` | 4.1, 104.1 | A light grey block with a half clear edge: light |
| `US91694.png` | 11.2 | A navy block: dark, under 3:1 on black |
| `US20371.png` | 2.1 | Nothing that shows: every pixel clear, so no logo |
| `US82682.png` | 27.5, 29.6 | A yellow disc in a palette image with a clear entry: light |

## Redactions

Nothing here identifies the real device or the home network.

| Real value | Replaced with |
| --- | --- |
| `DeviceID` (and the `hdhr-<id>.local` name built from it) | `1234ABCD` |
| `DeviceAuth` | `RedactedDeviceAuth000000` (same length) |
| `TargetIP` of the Mac that stood in for the server | `192.0.2.10`, or `[fe80::10]` over IPv6 |
| `TargetIP` of the iPhone running the HDHomeRun app | `192.0.2.20` |

The guide download carried no `DeviceAuth`, device id or address in its body.
