// Stub left by ticket 10. Ticket 30 fills this file and keeps this export.
// `app.ts` has already registered the route, behind the access check.
import type { RouteFactory } from "./app";

/** `GET /hls/…`: the playlists and segments of channels that are on. */
export const createHlsRoute: RouteFactory = () => () => {
  throw new Error("not implemented: ticket 30 fills server/http/hls.ts");
};
