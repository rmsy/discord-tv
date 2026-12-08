# Findings: the HDHomeRun

Ticket 1 owns this file and completes it. What is here so far is one read of the device on December 7, 2026: `discover.json`, `lineup.json` (plain and with `?show=all&tuning`), `status.json` and `lineup_status.json`. No channel was tuned and no guide data was fetched.

## Preliminary reads, December 7

| Expected from the documentation | What the device returned | Effect |
| --- | --- | --- |
| `discover.json` gives `TunerCount` and `DeviceAuth` | Confirmed. HDHomeRun FLEX 4K, model HDFX-4K, firmware 20261204, 4 tuners, `DeviceAuth` present. | None |
| `lineup.json` gives `GuideNumber`, `GuideName`, `Tags` and a stream URL | Partly. 98 channels with `GuideNumber`, `GuideName`, `VideoCodec`, `AudioCodec`, `HD` and `URL`. There is no `Tags` field. | Use the real field names |
| Protected channels carry a `drm` tag | Different. Three channels carry `DRM: 1`. All three are ATSC 3.0. | Hide on the `DRM` field (D7) |
| An `ATSC3` flag marks 3.0 channels | Not present on this firmware. The five 3.0 channels show `Modulation: "atsc3"` (only with `?tuning`), HEVC video and AC-4 audio. | Filter on codec or modulation (D7) |
| Regular channels are MPEG-2 with AC-3 audio | 89 of 93 are. Four are H.264 with AC-3: 23.4, 23.5, 23.6 and one named "Unknown" at number 5007. | The transcoder accepts H.264 input. The unnamed channel is hidden. |
| Hidden channels can be respected | The plain and `show=all` lineups are identical, so nothing is hidden on the device today. | No hidden list work in v1 |
| `status.json` reports each tuner | It exists. With all tuners idle it returns only `Resource` per tuner. | Fields for a tuner in use are still to be read |

The count friends see: 98 in the lineup, less 5 ATSC 3.0 and 1 unnamed, is 92.

## Still to answer (ticket 1)

- `status.json` with a tuner in use.
- The response when all four tuners are busy.
- How a viewer in the HDHomeRun app appears.
- What the device returns for no signal and for a failed tune.
- One guide download: days, size, and how its channels map to `GuideNumber`.
- Time from a stream request to the first bytes.

Fixtures captured by ticket 1 go in `server/testing/fixtures/device/`, with `DeviceAuth` and the home IP address redacted.
