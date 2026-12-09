# Findings: the video engine on a real iPhone

Ticket 169. Captions, full screen and picture in picture in the video engine, checked where only a real iPhone, or Safari on a Mac, can show them. Run on December 8 to 9, 2026, 23:50 to 00:08 UTC.

Used: Isaac's iPhone running Safari 27.2 (the page saw `iPhone OS 18_7`, the version Safari reports since it froze that number), and Safari on his dev Mac. The engine's development page (`site/src/video/dev/`) was at `31d5457`. It was served by `pnpm dev` on the dev Mac, beside a home server with `ENCODER=x264` (VideoToolbox drops captions, #55), reading the HDHomeRun FLEX 4K on the home network. Channel 5.1 (MPEG-2, 1080i) has captions. The phone reached both servers over the home Wi-Fi.

Some passes used a copy of the page that logged every media and presentation event, and took one reading a second (position, `paused`, `readyState`, buffer ahead). That copy is not in the repository. Passes marked "logged" below come from it. The rest are what Isaac saw and reported.

## The short version

- **Captions in the iPhone's full screen player: yes.** With CC1 chosen they show. With captions off before going full screen, none show.
- **Captions in picture in picture: yes**, on the iPhone and in Safari on the Mac.
- **Back on the page, the page's own captions return, and only one set shows**, after full screen and after picture in picture, on both devices.
- **Leaving full screen: the picture often freezes.** After a stay of about 8 seconds or more, the picture stays frozen while the video element and the engine both report `playing`. That happened 3 times out of 3. After a short stay it started again by itself (3 of 3). Filed as #242.
- **The phone's own caption menu is not undone.** Picking a track in it while in full screen shows captions. Back on the page they are gone. Isaac decided the page should keep the phone's choice: #243.
- **Low Power Mode:** the muted picture does not start by itself. The engine reads `paused`, and a tap that calls `resume` starts it. This is as designed.
- The development page does not open on a Mac with the repository's own Vite config: #241.

## Answers

### Does the iPhone's full screen player show the captions, and stop when they are off?

Yes to both. With CC1 chosen on the page, captions showed in the phone's full screen player. Isaac then chose Off on the page and went full screen again, and no captions showed.

### Does picture in picture show the chosen captions? The same in Safari on a Mac?

Yes on the iPhone, with CC1 chosen. Yes in Safari on the Mac. There, after closing picture in picture, the page kept playing with its own captions back.

Switching to another app while in full screen moved the video straight into picture in picture, and it kept playing (logged: no `pause` at all, 32 s of steady play). It stayed in picture in picture when Isaac came back to Safari.

Leaving picture in picture pauses the video. In both logged passes the engine's `play()` worked and the picture kept moving. Once, unlogged and early on, Isaac closed picture in picture with its × and found the video paused on the page. That is noted in #242 for whoever fixes the freeze.

### Leaving full screen pauses the video. Does the picture start again by itself within about a second?

**Not reliably.** Isaac saw it fail on his first try. The logged passes, all muted, swiping down out of full screen:

| Stay in full screen | What happened |
|---|---|
| 2.0 s, 2.8 s, 3.7 s | Stood still about 0.4 s, then played |
| 8.1 s, 9.7 s, 21.0 s | Frozen for 4 to 6 s until Isaac went full screen again, which started it |

The events were the same every time: `webkitpresentationmodechanged` (to inline), `webkitendfullscreen`, then about 0.3 s later `pause`. The engine called `play()` at once, then came `play` and `playing`, and `play()` resolved. In the frozen cases nothing followed. `paused` stayed false, `readyState` 4, nothing was seeking, and the buffer ahead kept growing, but the position never moved. No `pause`, `waiting` or `stalled` event came, so the engine went on saying `playing` while its delay grew by a second every second.

Unlogged: once, while it was frozen, tapping Unmute (which calls `play()` again) did not start it. Once with the sound on, the picture stood still briefly and then played. One try is too few to say that sound prevents the freeze.

The engine starts a picture again only on `pause` (and when the page becomes visible), and nothing of the kind fires here, so it cannot see this freeze. #242 asks it to notice a `playing` picture whose position stops moving, and to start it some other way than calling `play()` again.

### Choosing a caption track in the phone's own full screen menu: is it undone?

**No.** With captions off on the page, Isaac went full screen and picked a track in the phone's menu, and captions appeared. When he left full screen, the page showed none. So the phone's choice holds only while in full screen. This pass was not logged, so it is not known whether the page can see the phone's choice: whether `change` fires, or whether the track's `mode` changes.

Isaac's decision (2026-12-08): the page keeps the phone's choice. #243 first finds out what the page can see, then builds it in the engine and `useTracks`.

### With Low Power Mode on, does the muted picture start by itself?

No. The page read `paused` and showed its Play button, and tapping it started the picture. That is the engine's designed fallback. The real player page has no Play button: `usePlayer` calls `resume` on any click or key while the engine reads `paused`, so a tap anywhere starts it. Whether the page should also show something that invites the tap was not checked here; it is left for Isaac in the pull request.

### Back on the page after each of these, do the page's own captions return, with the browser's off?

Yes, after full screen and after picture in picture, on the iPhone and on the Mac. Captions came back in the page's own style with only one set showing. That includes the frozen case, where the captions came back too but the picture behind them was still.

## Other things seen

- The page stayed "not hidden" (`document.hidden` false) for the whole time the video was in picture in picture with another app in front.
- The time lost to a freeze is never made up while `site/src/video/sync.ts` is a stub. In the logged pass the page went from 3.8 s to 20.3 s behind over three freezes.
- `/src/video/dev/player.html` is redirected to `/src/video/dev/player` by the Cloudflare plugin. On the Mac's case-insensitive disk, Vite then serves `Player.tsx` there. The check ran with a scratch config without that plugin (#241).

## Later tickets these findings change

- #242 (new): notice and restart a picture frozen after leaving the iPhone's full screen.
- #243 (new, blocked by #242): keep a caption choice made in the phone's own menu.
- #241 (new): the development page on a Mac.
- #35 (viewer sync, PR 189 open): a freeze can leave a page 20 s or more behind, so sync must win that back, not only small drifts. Its jump at 3 s or more behind covers it once the picture moves again.
- #186 (sync speed in Safari and on an iPhone) can use the same setup: the development page from `pnpm dev` on the dev Mac (with the #241 workaround until it is fixed), a home server with `HOST=0.0.0.0` and `SITE_ORIGIN` set to the dev server's LAN address, and the phone on the home Wi-Fi.
