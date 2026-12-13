// The HTTP app: every route of the contract, registered once. The tickets
// that fill the routes never edit this file.
import { errorStatus, routes, type ErrorResponse } from "@discord-tv/shared";
import { Hono, type Context, type Handler } from "hono";
import { cors } from "hono/cors";
import type { Config } from "../config";
import type { Device } from "../device";
import type { GuideModule } from "../guide";
import type { Logger, Runtime } from "../runtime";
import type { Transcoder } from "../transcode";
import { VERSION_HEADER } from "../version";
import { createAccessCheck } from "./access";
import { createChannelsRoute } from "./channels";
import { createEventsRoute } from "./events";
import { createGuideRoute } from "./guide";
import { createHlsRoute } from "./hls";
import { createLogosRoute } from "./logos";
import { createWatchRoutes } from "./watch";

/** Everything a route can reach. `server/index.ts` builds it once. */
export interface ServerContext {
  config: Config;
  runtime: Runtime;
  log: Logger;
  device: Device;
  guide: GuideModule;
  transcoder: Transcoder;
  /** The commit this server runs, or null when it could not be read. */
  version: string | null;
}

/**
 * Called once as the server starts, so a route can set itself up there, by
 * listening to `server.runtime.events` for example.
 */
export type RouteFactory = (server: ServerContext) => Handler;

const fail = (c: Context, error: "bad_request" | "server_error") =>
  c.json<ErrorResponse>({ error }, errorStatus[error]);

export function createApp(server: ServerContext): Hono {
  const { config, log, runtime, version } = server;
  const app = new Hono();

  // Every answer says which commit sent it, a refusal or a preflight too, so
  // anyone can tell what the server Mac runs without the passcode (issue
  // 368). Set after the rest, so no answer leaves without it.
  if (version) {
    app.use(async (c, next) => {
      await next();
      c.res.headers.set(VERSION_HEADER, version);
    });
  }

  // Only the path is ever logged. The query can carry the passcode
  // (`shared/README.md`), and nothing here says who asked.
  app.use(async (c, next) => {
    const startedAt = runtime.clock.now();
    await next();
    const hlsFile = c.req.path.startsWith(`${routes.hls}/`);
    // A page asks for a playlist or a segment every second or so.
    if (hlsFile && c.res.status < 400) return;
    log.info("request", {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: runtime.clock.now() - startedAt,
    });
  });

  // CORS comes before the access check and wraps everything after it, so a
  // refusal, an error and an unknown address all carry its headers. Without
  // them the browser reports a network error, and the page could not tell
  // "private" from "offline" (A3, A4).
  app.use(
    cors({
      origin: config.siteOrigin,
      allowMethods: ["GET", "POST"],
      // sentry-trace and baggage carry a Sentry trace from the page (issue 411).
      allowHeaders: [
        "Authorization",
        "Content-Type",
        "sentry-trace",
        "baggage",
      ],
      exposeHeaders: [VERSION_HEADER],
      maxAge: 600,
    }),
  );

  app.use(createAccessCheck(server));

  const watch = createWatchRoutes(server);
  app.get(routes.channels, createChannelsRoute(server));
  app.get(routes.guide, createGuideRoute(server));
  app.post(routes.watch, watch.watch);
  app.post(routes.heartbeat, watch.heartbeat);
  app.post(routes.leave, watch.leave);
  app.get(routes.events, createEventsRoute(server));
  app.get(`${routes.hls}/*`, createHlsRoute(server));
  app.get(`${routes.logos}/*`, createLogosRoute(server));

  // An address or a method that the contract does not have.
  app.notFound((c) => fail(c, "bad_request"));

  app.onError((error, c) => {
    log.error("request_failed", {
      method: c.req.method,
      path: c.req.path,
      error,
    });
    return fail(c, "server_error");
  });

  return app;
}
