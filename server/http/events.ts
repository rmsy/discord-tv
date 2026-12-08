// Stub left by ticket 10. Ticket 31 fills this file and keeps this export.
// `app.ts` has already registered the route, behind the access check.
import type { RouteFactory } from "./app";

/** `GET /events`: a server-sent event stream of `PushedEvent`. */
export const createEventsRoute: RouteFactory = () => () => {
  throw new Error("not implemented: ticket 31 fills server/http/events.ts");
};
