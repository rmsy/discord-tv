// Stub left by ticket 10. Ticket 29 fills this file and keeps this export.
// `app.ts` has already registered the route, behind the access check.
import type { RouteFactory } from "./app";

/** `GET /guide?from=…&to=…`. Answers `GuideResponse`. */
export const createGuideRoute: RouteFactory = () => () => {
  throw new Error("not implemented: ticket 29 fills server/http/guide.ts");
};
