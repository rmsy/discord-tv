# Discord TV: the Whisper design, picked screens

The screens Isaac picked from the Whisper design canvas, copied byte for byte on December 8, 2026. Reference only: never import from this folder, and do not reformat it.

Whisper is a full screen picture with no panels and no colour: thin white Hanken Grotesk type, line icons, hairlines, and one solid white pill for the primary action.

## Contents

| File | Screen | Built by |
| --- | --- | --- |
| `Main.dc.html` | Player, controls showing | #19 |
| `Muted-A.dc.html` | Start muted, the quiet pill | #19 |
| `Player-idle.dc.html` | Controls hidden, with captions | #19, #27 |
| `Channels-drawer.dc.html` | Channel drawer | #20 |
| `Guide-peek.dc.html` | Guide peek sheet | #21 |
| `Menu-captions-audio.dc.html` | Captions and audio menu | #22 |
| `Menu-watching.dc.html` | Who is watching | #23 |
| `Prompt-still-watching.dc.html` | Still watching? | #24 |
| `Prompt-channels-busy.dc.html` | Channel unavailable | #24 |
| `Prompt-shortcuts.dc.html` | Keyboard shortcuts | #24, #33 |
| `State-unauthorized.dc.html` | Private | #25 |
| `State-offline.dc.html` | Server offline | #25 |
| `State-tuning-4b.dc.html` | Tuning and handoff 4b | #25 |
| `Phone-player.dc.html` | Phone, player and favorites | #26 |
| `Phone-guide.dc.html` | Phone, guide list under the picture | #26 |
| `Phone-menu.dc.html` | Phone, captions and audio sheet | #26 |
| `Phone-landscape.dc.html` | Phone turned sideways | #26 |

- `canvas.json` is the canvas index. It also names the options that were not picked; those files are deliberately not here.
- `support.js` is what runs the pages in a browser. It is not part of the design.

## Viewing

Start a local web server in this folder (for example `python3 -m http.server`), then open a `.dc.html` file through it. Opening a file directly may not work, because some browsers block its scripts.

## Where a screen is out of date

Some screens were drawn before the last decisions. The decisions in `docs/requirements.md` win:

- **No row of channel cards.** `Main`, `Muted-A`, `Menu-captions-audio` and `Menu-watching` still draw a row of channel cards along the bottom. It does not exist (D2). The captions and audio menu sits just above the control row instead.
- **A "Channels" pill opens the drawer** (D10). No screen draws it. It sits beside "Guide" in the top bar, and in the phone's landscape layout.
- **No signal and failed tune are not drawn** (D11). They follow `Prompt-channels-busy`.
- **Channel number entry is not drawn.** It follows the large thin number on `State-tuning-4b`.
- **`Phone-landscape` says "Click to unmute".** On touch screens it is "Tap to unmute".
- **Phone rows draw no star.** Each row has one (D15).
- **Tab order differs** between `Channels-drawer` and `Phone-player`. D13 decides which tab opens.
- **The guide has two day tabs** (D29). `Guide-peek` and `Phone-guide` draw three: "Tonight", "Tue 8" and "Wed 9". They are "Today" and "Tomorrow".

The live canvas: https://claude.ai/artifact/1TSo63KQGQJfecK28xk7MX
