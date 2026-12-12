# Findings: viewer sync in Safari and on an iPhone

Ticket 186. Whether sync's changes of speed and its jumps hold up in Safari. Run on December 12, 2026, 20:53 to 21:35 UTC, on Isaac's dev Mac (macOS 27.2.1), with the code at `08af523`.

The ticket asked Isaac to listen and watch. He asked for it to be measured instead, so nobody listened. What that leaves open is under "Not checked".

Used: a home server on the dev Mac with `ENCODER=x264`, reading the HDHomeRun FLEX 4K, and the engine's development page (`site/src/video/dev/`) on channel 11.1. A script added to the page logged every media event and took a reading each 250 ms: position, speed, how far behind the server's clock, and what was loaded ahead. The script is not in the repository. The viewers were:

- **Safari 27.2**, driven by `safaridriver`, in two windows.
- **The Mac's own WebKit** in a small window of its own, the engine Safari runs on.
- **Chromium**, the one Playwright installs.
- **Safari in an iPhone simulator** (iPhone 17, iOS 26.4). A simulator runs an iPhone's Safari on the Mac's hardware, so it shows what the page does, and not how a phone's own player behaves.

"Sound on" means unmuted at 1% volume.

## The short version

- **Two Safari windows on one channel, sound on, stay in step:** 35 ms apart in one run and 111 ms in the other. In the first they ran for nearly 10 minutes without another change of speed.
- **At a steady speed, 5% or 10% off, the sound keeps its pitch, with no gaps and no clicks**, by the method Safari asks macOS for. The same in Chromium at 10%.
- **Each change of speed is a short stutter in Safari on a Mac too.** The picture stands still for 0.17 s and falls 0.23 to 0.34 s behind. #295 found the same on the iPhone. In Chromium it costs nothing.
- **In Safari a first correction has three of these, where sync means it to have two:** #398.
- **With the sound on, a page out of sight or in picture in picture stays in step on the Mac.** With it off, Safari pauses a hidden page. The picture jumps back by itself a quarter of a second after the page returns, is up to 0.6 s late for a second or two, and is level after 19 s (added to #399).
- **After a minute away, the simulated iPhone starts again by itself at once, but 1.9 s late,** and takes 25 s to make that up: #399.

## Answers

### With the picture 10% slow, does speech sound natural, with no crackle, drop-outs or change of pitch?

**Yes while the speed is steady, as far as measuring can say. At each change of speed there is a short stutter in Safari.**

The first viewer of a channel started 4.2 to 5.7 s ahead and played 10% slow for 30 to 47 s.

**Steady speed.** WebKit asks macOS to stretch the sound with its "spectral" method whenever the speed is not 1. That method was run over 24 s of synthetic speech and a 440 Hz tone, to a file. Chromium played the same files, and its output was recorded.

| | Pitch of speech (176.5 Hz) | 440 Hz tone | Longest gap | Clicks |
|---|---|---|---|---|
| Safari's method, 10% slow | 175.8 Hz | 439.7 Hz | none | none |
| Safari's method, 5% slow | 176.5 Hz | 439.6 Hz | none | none |
| Safari's method, 5% fast | 176.5 Hz | 439.9 Hz | none | none |
| Safari's method, 10% fast | 176.5 Hz | 439.9 Hz | none | none |
| Chromium, 10% slow | 176.5 Hz | 440.0 Hz | none | none |
| Chromium, 10% fast | 176.5 Hz | 440.0 Hz | none | none |

A gap is a stretch of 10 ms or more at under a tenth of the source's level. A click is a burst above 12 kHz louder than any in the source by more than 1 dB. Slowed without keeping the pitch, the tone came out at 396 Hz, so the test can tell. This is Safari's method and not a recording of Safari: its own sound could not be recorded without giving a new permission on the Mac.

**Changes of speed.** The position was read thousands of times a second across each change, with sync switched off so that nothing else moved it:

| Change | Real Safari falls behind by | Picture stands still |
|---|---|---|
| 1 to 0.9 | 270 ms | 170 ms |
| 1 to 0.95 | 285 ms | 169 ms |
| 1 to 1.05 | 317 ms | 169 ms |
| 1 to 1.1 | 333 to 336 ms | 169 to 170 ms |
| back to 1, from any of them | 268 to 274 ms | 169 to 170 ms |
| 1.1 to 1.05 | 233 ms | 166 ms |

The Mac's WebKit gave the same numbers within 10 ms, muted or not. The sound most likely stops with the picture, since the two run on one clock and Isaac heard both stutter on the iPhone (#295), but that was not recorded here.

So #295's fix matters as much for Safari on a Mac, and it works there: once the first correction ended, no Safari page changed speed again unless it had been paused. (One page in the Mac's WebKit needed a second correction straight after its first, then rested.) But real Safari made three changes in the first correction on all four pages. On three, the cause is known. It gives the speed back as a 32-bit number (0.9 as 0.8999999761581421), sync takes that for someone else's change, and times the cost of a change as nothing. Filed as #398. The fourth started close to the target and went 0.95, 1.05, 1: it was turned round, which may happen without that fault too.

On Isaac's own iPhone, #295 and the check of its fix answered the stutter. How the sound is there at 10% slow was not looked at.

### Are two viewers in step?

**Yes on the Mac, and between the Mac and a simulated iPhone.** Each row is a pair on one channel after both had settled. T5 allows 500 ms.

| Pair | Behind the server's clock | Apart |
|---|---|---|
| Safari and Safari, sound on | 8,127 and 8,162 ms | 35 ms |
| Safari and Safari, sound on, second run | 8,131 and 8,020 ms | 111 ms |
| WebKit and WebKit, sound on | 7,846 and 8,112 ms | 266 ms |
| WebKit with sound and the simulated iPhone, muted | 7,854 and 7,960 ms | 106 ms |

Once settled, a page's reading moved by no more than a few ms. Where it settles depends on what its last change of speed cost, so two pages can rest on opposite sides of the target, as in the third row. These are the pages' own readings against the server's clock.

### After a minute away from Safari on the iPhone, does the picture jump back within a second or two, without a tap?

**It starts and jumps by itself, but lands 1.9 s late. Checked in a simulator only.**

The simulator does not stop an app that is left, and there the picture played on for the whole minute and stayed in step. So Safari's web processes were stopped by hand while another app was in front, as iOS holds an app it has suspended.

| Away for | Behind when it ran again | After the first jump | Level with the target |
|---|---|---|---|
| 57 s | 58.9 s | 9.9 s, after 0.1 s | after 25 s |
| 17 s | 17.7 s | 8.2 s, after 0.2 s | after 8 s |

The first column is how long the page was stopped. The picture played on for the 7 s or so that were loaded before it stood still, so it is that much less behind.

No tap was needed. Being 1.9 s late is outside T5's half second, and is filed as #399.

On the Mac, a Safari page behind another tab for a minute with the sound on played on and never left its place. With the sound off, Safari paused it. Back on the page 45 s later, it jumped to the target in a quarter of a second, with no click. Starting again and the correction after it cost up to 0.6 s more for a second or two, and it was level after 19 s. That too is just outside T5's half second, and is added to #399.

### Does the picture stay in step in picture in picture?

**Yes on the Mac.** In Safari, 45 s in picture in picture moved the reading by 1 ms, and so did closing it with the page's button. In the Mac's WebKit it held for 56 s, 50 of them with the page itself hidden.

On the iPhone it was not measured: the simulator has no picture in picture. `video-engine.md` logged 32 s of steady play there without a pause, before sync was built.

## Not checked

- Nobody listened to Safari at 10% slow. For Safari's method at a steady speed the numbers rule out a change of pitch, gaps and clicks. They cannot say whether a voice sounds natural.
- What Safari itself sends to the speakers, at 10% slow and across a change of speed.
- On a real iPhone: speech at 10% slow, staying in step with the Mac, coming back after a minute away, and staying in step in picture in picture.
- Google Chrome itself. Chromium stood in for it.

## Later tickets these findings change

- #398 (new): a first correction in Safari stutters three times, not twice.
- #399 (new): a page that was away for a minute comes back two seconds behind.
