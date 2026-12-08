// The least that keeps a stranger out, left by ticket 10 so that every route
// is refused without the passcode from the start. Ticket 18 fills this file
// and keeps this export: it slows repeated wrong tries and owns the tests of
// every way a passcode can be wrong.
import { createHash, timingSafeEqual } from "node:crypto";
import {
  errorStatus,
  PASSCODE_QUERY,
  readPasscode,
  type ErrorResponse,
} from "@discord-tv/shared";
import type { MiddlewareHandler } from "hono";
import type { ServerContext } from "./app";

/** Hashed, so the comparison takes the same time whatever was sent. */
const digest = (passcode: string): Buffer =>
  createHash("sha256").update(passcode).digest();

/**
 * The check in front of every route, HLS files included (A2). `app.ts` puts
 * it behind CORS, so a refusal carries the CORS headers and the page can
 * tell "private" from "offline" (A3).
 */
export const createAccessCheck = ({
  config,
}: ServerContext): MiddlewareHandler => {
  const expected = digest(config.passcode);
  return async (c, next) => {
    const passcode = readPasscode(
      c.req.header("Authorization"),
      c.req.query(PASSCODE_QUERY),
    );
    if (passcode === null || !timingSafeEqual(digest(passcode), expected)) {
      const refusal: ErrorResponse = { error: "unauthorized" };
      return c.json(refusal, errorStatus.unauthorized);
    }
    await next();
  };
};
