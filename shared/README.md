# The contract

What the site and the home server say to each other, as zod schemas and the types inferred from them. The site checks every answer against these schemas, and the server checks every request.

**Frozen once ticket 6 has merged.** If something is missing or wrong, stop and raise it in an issue. Do not patch it locally or work around it with a cast.

The site and the home server update separately, so a change Isaac rules on here must still work with the previous version of the other side, and any older one still running: "Across versions" in `docs/architecture.md` says how.

- `index.ts` is the contract. Import it as `@discord-tv/shared`.
- `fixtures/` holds an example of every payload and one scene for every screen. Import it as `@discord-tv/shared/fixtures`. It is for tests and the scene gallery, and never ships with the site.

## Conventions

- A time is a number of milliseconds since the Unix epoch (`Timestamp`). The page turns times into the viewer's own clock, so the server never needs a time zone.
- A channel is known by its number as the device writes it: `"7.1"`, `"55.12"`, `"5007"` (`ChannelNumber`).
- Bodies are JSON. The server reads a request body as JSON whatever its `Content-Type`.
- In an answer, a field that has no value is `null`. It is not left out.

## Routes

The site's Worker answers one route on the site's own origin: `GET /config` gives `SiteConfig`, the contact name for the offline screen and the home server's address.

Everything else is on the home server, relative to `homeServerUrl`. The paths are in `routes`.

| Route                    | Request            | Answer                                                                 |
| ------------------------ | ------------------ | ---------------------------------------------------------------------- |
| `GET /channels`          |                    | `ChannelsResponse`: every channel friends can watch, with now and next |
| `GET /guide?from=…&to=…` | `GuideQuery`       | `GuideResponse`: every programme on in that window, per channel        |
| `POST /watch`            | `WatchRequest`     | `WatchResponse`, once the picture is ready                             |
| `POST /watch/heartbeat`  | `HeartbeatRequest` | `HeartbeatResponse`                                                    |
| `POST /watch/leave`      | `LeaveRequest`     | 204, no body                                                           |
| `GET /events`            |                    | a server-sent event stream of `PushedEvent`                            |
| `GET /hls/…`             |                    | the playlists and segments of channels that are on                     |
| `GET /logos/<id>.png`    |                    | a channel's logo, as a PNG                                             |

## The passcode

The server checks the passcode on every route, and accepts it two ways on every route:

- in the `Authorization` header, as `Bearer <passcode>`;
- in the query, as `passcode=<passcode>`.

If a request carries both, the header is the one checked. In both places the passcode is percent-encoded as `encodeURIComponent` writes it. `passcodeHeaders`, `withPasscodeQuery` and `readPasscode` do this, so neither side writes it by hand.

| Kind of request                                                            | How it carries the passcode                                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| fetch: `/channels`, `/guide`, `/watch`, `/watch/heartbeat`, `/watch/leave` | the header                                                                      |
| a leave sent with `navigator.sendBeacon` as the page closes                | the query, because a beacon cannot set a header                                 |
| the event stream, `/events`                                                | the query, because `EventSource` cannot set a header                            |
| HLS playlists and segments, `/hls/…`                                       | the query, on every playlist and every segment request                          |
| channel logos, `/logos/…`                                                  | the query, because an `<img>` cannot set a header. `logoUrl` writes the address |

HLS uses the query because a plain GET needs no CORS preflight, and a header would add one to every segment.

A passcode in a query can end up in an access log. Whatever sits in front of the server must leave the query out of its logs.

## Logos

`logo` on a channel is the logo the free guide gives it (D33), as `{ id, dark }`. The server copies each logo and serves it at `/logos/<id>.png`, so a viewer's browser never contacts the guide. The `id` is the server's own; the page only puts it in the logo's address. `dark` is true when the logo is under 3:1 contrast against black, and the page draws it white. `logo` is null when the guide gives the channel no logo or the server has no copy of it yet, and the page shows the channel's name in its place.

## Watching

`POST /watch` is both start and join: the page names a channel and the server decides. The request stays open until the picture is ready, and then answers with where the playlist is, how often to send a heartbeat, and the session id.

The session id is all the server knows about a viewer. The server makes it up. It names no person, browser or address, and nothing else about a viewer is in any request.

To change channel, the page sends `POST /watch` again with its `sessionId`. The session moves when the new channel is ready. If the request fails, the session is still on the channel it was on, so "Stay on 7.1" needs no request.

## The idle rule

The page sends a heartbeat every `heartbeatIntervalMs` while a channel is open.

- **Reporting interaction.** `interacted` is true when the viewer has pressed a key, clicked, tapped or moved the pointer since the last heartbeat the server answered.
- **"Still watching?"** Every heartbeat answers with `stillWatching: { asksAt, stopsAt }`, two moments on the same clock as `serverTime`. They hold for as long as the viewer does not interact: `asksAt` is when the page shows "Still watching?" (the idle time, 2 hours), and `stopsAt` is when the stream stops if nobody answers (60 seconds later). The page counts down to `stopsAt`.
- **While it is showing**, only "Keep watching" counts as interaction.
- **"Keep watching"** is a heartbeat sent at once with `interacted: true`. Its answer moves both moments forward.
- **Choosing a channel** counts as interaction.
- **Asking again by itself** for a channel that stopped does not. The page sends `retry: { asksInMs }` in `POST /watch`, how long until `asksAt` as it last heard, and the moments carry on, even though the server may have dropped the session with the channel.
- **"Stop"** is a leave.
- **No answer.** At `stopsAt` the server drops the session, and a later heartbeat answers `unknown_session`. A page that gets `unknown_session` after its last `stopsAt` has passed stays stopped. Before that, it missed heartbeats or the server restarted, and it asks to watch again.

## Sync

Every `WatchResponse` and `HeartbeatResponse` carries `serverTime` and `targetDelayMs`. Each page holds its player `targetDelayMs` behind the server's clock, measured against the timestamps in the playlist, so friends on one channel see the same moment.

## Pushed events

`GET /events` sends a `snapshot` first, then `viewers` and `availability` whenever either changes. Each event has no event name, and its data is one JSON `PushedEvent`. Every event carries its whole value, so a missed one does no harm. Every page gets the same events.

- `viewers` maps a channel to how many pages are watching it. Channels nobody watches are left out.
- `availability` is either "any channel can be watched" or the list of channels that can be joined. It never says why, and no field anywhere says how many tuners there are.

## Errors

Every failure is an `ErrorResponse`: JSON with one code, sent with the status in `errorStatus`.

| Code              | Status | Meaning                                                    |
| ----------------- | ------ | ---------------------------------------------------------- |
| `unauthorized`    | 401    | The passcode is missing or wrong                           |
| `bad_request`     | 400    | The request does not match the contract                    |
| `unknown_channel` | 404    | No channel friends can watch has that number               |
| `unknown_session` | 404    | The server no longer has that session                      |
| `all_tuners_busy` | 409    | Nothing is free. `joinable` lists the channels that are on |
| `no_signal`       | 502    | The channel has no signal right now                        |
| `tune_failed`     | 502    | The channel could not be tuned                             |
| `server_error`    | 500    | Anything else                                              |

An answer that is not an `ErrorResponse`, or no answer at all, means the server cannot be reached.

## Tracks

`StreamTracks` is the shape of the caption and audio tracks a stream carries. The player reads them from the stream. The server does not send them.

## What the browser remembers

`Remembered` is the last channel, the volume, the favorites and the last tab of the channel list. It is kept in the browser and never sent to the home server.

## Scenes

A `Scene` (`fixtures/scene.ts`) is everything a page holds at one moment, enough to draw one screen. It is not sent anywhere. `scenes` has one for every screen in `design/` and for the states the design does not draw, each under its own name, such as `scenes.noSignal`.
