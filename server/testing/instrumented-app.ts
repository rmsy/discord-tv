/**
 * A small Hono app behind `server/instrument.ts`, for `instrument.test.ts`:
 *
 *     cd server && SENTRY_DSN=… SINK_URL=… node --import tsx --import ./instrument.ts testing/instrumented-app.ts
 *
 * It answers like the home server: an error a route throws is logged and
 * answered 500 in `onError`. `/boom` asks `SINK_URL` with a `DeviceAuth`
 * first, as the guide download does, logs a warning and throws. `/flush`
 * sends whatever Sentry still holds. Once it listens it prints its port.
 */
import { routes } from "@discord-tv/shared";
import { serve } from "@hono/node-server";
import * as Sentry from "@sentry/node";
import { Hono } from "hono";
import { createLogger, systemClock } from "../runtime";

const sink = process.env.SINK_URL ?? "";
const log = createLogger({ clock: systemClock, write: () => {} });

const app = new Hono();
app.get("/boom", async () => {
  await fetch(`${sink}/api/xmltv?DeviceAuth=device-secret-0000`);
  log.warn("careless", { url: "/hls/7.1/index.m3u8?passcode=hunter2" });
  log.info("request", { path: "/boom" });
  log.info("listening", { url: "http://127.0.0.1" });
  throw new Error("failed at /boom?passcode=hunter2");
});
app.get(`${routes.hls}/*`, (c) => c.text("#EXTM3U"));
app.get(`${routes.logos}/*`, (c) => c.text("png"));
app.get(routes.events, (c) => c.text("data: {}\n\n"));
app.get("/flush", async (c) => c.json({ flushed: await Sentry.flush(5_000) }));
app.onError((error, c) => {
  log.error("request_failed", { path: c.req.path, error });
  return c.json({ error: "server_error" }, 500);
});

serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, ({ port }) => {
  console.log(port);
});
