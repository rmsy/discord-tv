/**
 * Every address on the home server, relative to `homeServerUrl` from the
 * site's `/config`. Request and response bodies are JSON. The server reads a
 * request body as JSON whatever its `Content-Type`, so a leave sent with
 * `navigator.sendBeacon` is understood.
 */
export const routes = {
  /** `GET`. Answers `ChannelsResponse`. */
  channels: "/channels",
  /** `GET` with `GuideQuery` as the query. Answers `GuideResponse`. */
  guide: "/guide",
  /** `POST` `WatchRequest`. Answers `WatchResponse` once the picture is ready. */
  watch: "/watch",
  /** `POST` `HeartbeatRequest`. Answers `HeartbeatResponse`. */
  heartbeat: "/watch/heartbeat",
  /** `POST` `LeaveRequest`. Answers 204 with no body. */
  leave: "/watch/leave",
  /** `GET`, a server-sent event stream of `PushedEvent`. */
  events: "/events",
  /** `GET` under this prefix: the playlists and segments of channels that are on. */
  hls: "/hls",
  /** `GET` `/logos/<id>.png`: a channel's logo, a PNG. See `logoUrl`. */
  logos: "/logos",
} as const;
