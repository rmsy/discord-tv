# Discord TV: requirements

Dec 8, 2026 · @Isaac

## The product in short

Friends open a link and watch over-the-air TV from Isaac's HDHomeRun Flex 4K (four tuners) at home. The link carries a passcode and opens straight into the player. Everyone on the same channel shares one tuner, sees the same moment, and can see how many others are watching what. There are no accounts and nothing is recorded.

Three to six viewers is typical, fifteen is unlikely, forty is the worst case. A few seconds behind live is fine.

The codes (A1, P3, T5) are there so tickets and conversations can point at a line. The research behind these choices, with sources, is in the requirements and feasibility document: https://claude.ai/artifact/Rps2wN2UfpBNUXfPFLUMZN

## Access

- **A1.** The link opens straight into the player on the last channel watched.
- **A2.** A passcode in the link is required, and the link is the only way in. The passcode is set as an environment variable on the home server, and changing it there revokes old links.
- **A3.** A clear message appears when the passcode is missing or wrong. There is no field to type a passcode, anywhere.
- **A4.** When the home server cannot be reached, an offline screen names who to contact. The name comes from a variable on the Cloudflare Worker, because the home server is unreachable when this screen shows.
- **A5.** No accounts. Nothing about a viewer is stored on the server.

## Player

- **P1.** Starts muted, with an obvious way to unmute.
- **P2.** Volume, full screen and picture in picture.
- **P3.** Closed captions on or off, where the channel carries them.
- **P4.** An alternate audio track menu, where the channel carries more than one. The labels follow D30.
- **P5.** Keyboard shortcuts.
- **P6.** Works in current mobile Safari on iPhone (iOS 17.1 or later) as well as desktop browsers. Older iOS versions are not supported.

## Channels and guide

- **C1.** The channel list comes from the device, limited to regular ATSC 1.0 channels. Protected channels are hidden.
- **C2.** What is on now and next for each channel, from Silicondust's free guide, refreshed once a day by the home server. The guide reaches about two days ahead (D29).
- **C3.** Favorites, chosen by each viewer and stored only in their own browser. Nothing is ever taken from the device's favorites.
- **C4.** The last channel and the volume are remembered in the browser.

## Tuners and viewers

- **T1.** One tuner per channel no matter how many friends watch it. The home server shares the stream.
- **T2.** Tuner usage shown, such as "3 of 4 in use". **Dropped by D5.**
- **T3.** When all tuners are busy, channels already being streamed stay selectable and all others show as unavailable.
- **T4.** A tuner used by someone at home in the HDHomeRun app counts as busy. Its channel cannot be joined from the site, because the device will not share that tuner.
- **T5.** The number of viewers is shown for each channel in use. Viewers watching live on the same channel are kept in sync with each other.
- **T6.** A forgotten tab releases its tuner: "Still watching?" appears after 2 hours without interaction, and the viewer is released shortly after if it goes unanswered. A channel is released once its last viewer leaves.
- **T7.** Clear messages for a channel with no signal and for a failed tune.

## Delivery

- **S1.** Standard HLS from the Mac, H.264 video and AAC audio, about 6 to 10 seconds behind live.
- **S2.** One quality level.
- **S3.** The site is hosted on Cloudflare Workers. Video is served straight from home and never passes through Cloudflare.

## Later, and never

Later, not in v1: signal strength per channel, pause and rewind, quality selection and automatic quality, a near zero delay "live mode", AirPlay and Chromecast, ATSC 3.0 channels, holding a tuner back for home use, the full grid guide, guide search and filters.

Never: recording, accounts, changing the passcode from inside the app.

## Decisions since (7 and 8 Dec 2026, design and build planning)

These were agreed after the requirements above were written. Where one disagrees with a line above, this section wins. The codes (D1, D2) are what tickets cite.

**From the design**

The design is Whisper: a full screen picture with no panels or colour, thin white type, line icons, hairlines, and one solid white pill for the primary action. The picked screens are in `design/`.

- **D1. Start muted with the quiet pill.** A solid white "Click to unmute" pill ("Tap to unmute" on touch screens). There is no volume slider while muted.
- **D2. Channels live in a side drawer.** It replaces the row of channel cards under the player, which does not exist anywhere, although some screens in `design/` still draw it.
- **D3. The guide is a peek sheet** over the lower half of the screen that keeps the picture playing. The full grid guide is a later backup and is not built.
- **D4. Tuning handoff 4b.** A black screen with the channel number, "Tuning WCGO, Trivia Night Live", a sweeping bar and "This might take a few seconds." When the stream is ready the picture settles in over about 1 second (opacity 0 to 1, scale 1.05 to 1, blur 14px to 0, `cubic-bezier(.4,0,.2,1)`) while the number and text fade out together during that same settle, gone by about 0.85 seconds.
- **D5. No tuner count anywhere in the UI. T2 is dropped.** Showing how many people watch which channel stays.
- **D6. Shortcuts follow the design's shortcut sheet**, approved as drawn: M mute or unmute, Up and Down volume, Left and Right previous or next channel, 0 to 9 type a channel number, G guide, S favorite this channel, C captions, A audio track, P picture in picture, F full screen, ? this list, Esc close.
- **D7. Regular channels are identified by codec and the `DRM` field.** The device has no ATSC 3.0 flag and no tags. A channel is hidden when `DRM` is set, when it is HEVC or AC-4 (or its modulation is `atsc3`), or when it has no real name. Regular channels in H.264 are kept. Today that is 98 in the lineup and 85 shown.
- **D8. UI copy says only what will happen or what the viewer can do**, in as few words as possible. It never explains how the system works or why.
- **D9. "Still watching?" gives 60 seconds** before the stream stops: "The stream will stop in 60 seconds.", with "Keep watching" and "Stop".

**Agreed on 8 Dec, where the design drew nothing**

- **D10. A "Channels" pill opens the drawer.** It sits beside "Guide" in the top bar, and in the phone's landscape layout.
- **D11. No signal and failed tune** both read "9.1 isn't available right now", following the channel unavailable prompt. With a channel to stay on, the buttons are "Stay on 7.1" and "Try 9.1 again". With none, they are "Channels", which puts the message away and opens the channel list, and "Try again", which asks for 9.1 again; the channel unavailable prompt does the same (decided 8 Dec, issue 190).
- **D12. The offline screen is built as drawn**: "The TV is off right now", "It should be back soon. Feel free to reach out to Isaac." (the name from the Worker's variable), "Check now", and "Last checked 8:52 PM".
- **D13. The drawer opens on Favorites** when the viewer has any and on All channels otherwise, and remembers the tab last used. The same on the phone.
- **D14. Left and Right step through Favorites** when the viewer has any and through all channels otherwise, wrapping at the ends. **Digits build a channel number with the dot left out**: 7 then 1 means 7.1, and 2, 3, 4 means 23.4. A period is accepted too. After 1.5 seconds without a key the page tunes to the matching channel, or to the first channel whose number starts with the digits. With no match nothing changes.
- **D15. On the phone each channel row has a star** to add or remove a favorite, and "5 watching" is plain text with no menu.

**Passcode and messages**

- **D16. The private screen says only "Sorry, Discord TV is private."** The passcode is read from the link, kept in the browser, and sent with every request to the home server, video segments included.

**How it is built**

- **D17. The home server is TypeScript on Node**, in one pnpm workspace with the site and a shared types package.
- **D18. Addresses.** `tv.isaacmoore.me` is the site on Cloudflare Workers. `tv-home.isaacmoore.me` is DNS only and points at the Mac at home through a forwarded port. The home IP address is fixed. The DNS record and the port forward are Isaac's to set up (D28).
- **D19. The server is an early 2024 MacBook Pro**, plugged in with the lid closed. It is not the Mac Isaac works on, and nothing in this project runs on it (D28). Checks on real hardware run on Isaac's dev Mac.
- **D20. HTTPS on the Mac is Caddy** with an automatic certificate, in front of the Node server. The repo carries an example Caddyfile. Isaac installs and runs Caddy.
- **D21. The encoder is switchable**: VideoToolbox on the Mac, software x264 in CI, so tests run on Linux runners. **The Mac has no captions for now** (decided 8 Dec). ffmpeg's VideoToolbox encoder cannot carry them, and x264, which can, costs about three times as much of the Mac (`docs/findings/captions.md`). P3 waits on a fixed ffmpeg, and issue 55 stays open to turn captions on then.
- **D22. Tests use a fake HDHomeRun and synthetic sample streams.** No broadcast recording goes into the repo, and no test calls Silicondust.
- **D23. Viewer counts and availability reach the page over a heartbeat and server-sent events.** There is no WebSocket.
- **D24. Replaced by D34** (11 Dec). It had Isaac deploy by hand: `pnpm deploy` for the site, and a launchd service for the home server.
- **D25. Frontend**: React, TypeScript and Vite with Cloudflare's Vite plugin, hls.js for playback, CSS modules with tokens lifted from the Whisper design, Hanken Grotesk hosted with the site.
- **D26. ATSC 3.0 channels are left out of v1**, because many are encrypted and the rest use AC-4 audio.
- **D27. The free guide is downloaded once every 20 to 28 hours at a random time**, as Silicondust asks, using a fresh `DeviceAuth` from the device.

**Scope**

- **D28. This project only develops the application.** Isaac deploys it to the server Mac himself. Nothing in this project runs on the server Mac, and no ticket sets up or tests the router, the port forward, DNS, Caddy on the server, or keeping the Mac awake. Development and checks on real hardware happen on Isaac's dev Mac or in the cloud. The repo keeps deployment notes and example files for Isaac to use (`docs/deploy.md`, `docs/runbook.md`, `ops/`).

**Guide**

- **D29. The guide has two day tabs, "Today" and "Tomorrow".** The free guide reaches about two days ahead just after a download and about a day less just before the next one (`docs/findings/device.md`), so there is no third day. Each tab shows what the guide holds for that day, and a row ends where its data ends. The guide screens in `design/` still draw three tabs.

**Audio**

- **D30. The audio menu's labels follow general rules**, never rules for one channel. Two tracks in the same language are numbered: "English", "English 2". A track with no language, or one tagged as several languages, is "Audio". A descriptive track is "Descriptive audio", and names its language only when that is not English: "Descriptive audio (Spanish)". Any other label that repeats is numbered the same way. A track that is silent, or whose sound does not match its label, is left as it is, the same as on a television. The home server writes the labels into the stream and the menu shows what arrives (`docs/findings/audio.md`).

**Layouts**

- **D31. A small window on a computer keeps the desktop layout.** The phone layouts are only for a phone: a touch screen whose shorter side is at most 500 pixels. A friend watching in a small window beside Discord gets the desktop screens, and they have to look right and stay usable there. Going full screen from a small window changes nothing under the picture.

**Streaming**

- **D32. A channel whose picture stops is stopped after about 20 seconds** (decided 8 Dec, issue 150). Once a channel is on, if its picture gains no new segment for 20 seconds, the home server stops it and frees its tuner, and everyone on it gets the no signal message (D11). They tune again when reception is back. A frozen picture is never left holding a tuner.

**Logos**

- **D33. Channels show their logo from the free guide** (decided 9 Dec). The home server takes each channel's `<icon>` from Silicondust's guide, keeps its own copy and serves it, so a viewer's browser never contacts Silicondust. A logo sits straight on black with no tile behind it. A logo under 3:1 contrast against black is shown white; every other logo keeps its colours. A channel with no logo shows its guide name in the logo's place. Logos appear in the channel drawer beside the number, small in the now playing line before the channel number, in the guide in place of the call letters, above the number on the tuning screen, and in the phone's lists and now playing line (`docs/findings/logos.md`).

**Deploys**

- **D34. Deploys run by themselves once CI passes** (decided 11 Dec, replacing D24).
  - The site deploys by itself on every push to main whose CI run passes, from GitHub Actions, using a GitHub environment named `production`. It does not wait for the home server.
  - The home server is updated by an updater on the server Mac that Isaac installs. It takes the newest commit on main that passed CI and restarts the server only when nobody is watching. Isaac stops viewers himself if an update cannot wait.
  - Merges to main need the "CI passed" check, through a ruleset Isaac turns on himself.
  - Because the two update separately, every version of the site must keep working with the home server before and after it, and the other way round.
  - Agents still never deploy, start or re-run a deploy, or run anything on the server Mac. Writing the deploy workflow and the updater is development; installing and running them is Isaac's. Where D28 says Isaac deploys himself, that now means he sets these up and runs them.
