# The engine on a page of its own

For development only: the video engine playing a real stream, with plain buttons where the player's controls will be. The built site never includes it. `e2e/videoEngine.spec.ts` drives it, and it is the page to open to try the engine in a browser or on a phone before the player page (ticket 32) exists.

Run `pnpm dev`, and a home server whose `SITE_ORIGIN` is the dev server's address, then open:

```
/src/video/dev/player.html?server=http://localhost:8080&passcode=…&channel=7.1
```

- `server` is the home server's address and `passcode` its passcode, written as the site's own link carries it (`encodeURIComponent`).
- `channel` is the channel to watch. Without it the page watches the first channel the server lists.

The address works with or without `.html`: the Cloudflare plugin redirects `player.html` to `player`. So no other file here may be called `player` in any case (`Player.tsx` was, and a Mac's case-insensitive disk served it in the page's place).

The page asks to watch, plays the answer, and sends heartbeats. It leaves the engine on `window.videoEngine` and every error the engine reported in `window.videoErrors`.
