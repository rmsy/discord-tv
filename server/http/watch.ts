// Stub left by ticket 10. Ticket 30 fills this file and keeps this export.
// `app.ts` has already registered the routes, behind the access check.
import type { Handler } from "hono";
import type { ServerContext } from "./app";

export interface WatchRoutes {
  /** `POST /watch`. Answers `WatchResponse` once the picture is ready. */
  watch: Handler;
  /** `POST /watch/heartbeat`. Answers `HeartbeatResponse`. */
  heartbeat: Handler;
  /** `POST /watch/leave`. Answers 204 with no body. */
  leave: Handler;
}

const notImplemented = (): never => {
  throw new Error("not implemented: ticket 30 fills server/http/watch.ts");
};

export type CreateWatchRoutes = (server: ServerContext) => WatchRoutes;

/**
 * The three share whatever starts and stops a channel, so they are made
 * together, once, as the server starts.
 */
export const createWatchRoutes: CreateWatchRoutes = () => ({
  watch: notImplemented,
  heartbeat: notImplemented,
  leave: notImplemented,
});
