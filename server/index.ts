// Starts everything: the settings, the runtime, each module and the HTTP app.
// The tickets that fill the modules never edit this file.
import { once } from "node:events";
import { realpathSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { ConfigError, loadConfig, type Config } from "./config";
import { createTunerState } from "./core";
import { createDevice } from "./device";
import { createPoller } from "./device/poller";
import { createGuide } from "./guide";
import { createApp } from "./http/app";
import {
  createLogger,
  createRuntime,
  systemClock,
  type Clock,
  type Logger,
  type Runtime,
} from "./runtime";
import { createTranscoder } from "./transcode";
import { readVersion } from "./version";

export interface RunningServer {
  /** Where it listens, such as "http://127.0.0.1:8080". */
  url: string;
  runtime: Runtime;
  /** Stops everything and leaves nothing running. Safe to call twice. */
  stop: () => Promise<void>;
}

/**
 * Resolves once the server is listening. Rejects, with nothing left running,
 * when the device cannot be reached or anything else fails to start.
 */
export async function startServer(options: {
  config: Config;
  log: Logger;
  clock?: Clock;
  /** The commit it runs, sent on every answer. `pnpm start` reads it. */
  version?: string | null;
}): Promise<RunningServer> {
  const { config, log, clock = systemClock, version = null } = options;
  const runtime = createRuntime({ clock, log, sessions: config.sessions });
  const base = { config, runtime, log };

  const device = createDevice(base);
  const guide = createGuide({ ...base, device });
  const transcoder = createTranscoder({ ...base, device });
  const poller = createPoller({ ...base, device });
  const app = createApp({ ...base, device, guide, transcoder, version });

  let http: Server | null = null;
  let stopping: Promise<void> | null = null;
  const stop = (): Promise<void> =>
    (stopping ??= (async () => {
      // Pages first: an open event stream or segment would keep it waiting.
      // Then each part, in the reverse of the order they started.
      for (const stopPart of [
        async () => {
          if (!http?.listening) return;
          const closed = once(http, "close");
          http.close();
          http.closeAllConnections();
          await closed;
        },
        () => runtime.stop(),
        () => poller.stop(),
        () => guide.stop(),
        () => transcoder.stop(),
        () => device.stop(),
      ] satisfies (() => void | Promise<void>)[]) {
        try {
          await Promise.resolve(stopPart());
        } catch (error) {
          // One that fails must not keep the rest from stopping.
          log.error("stop_failed", { error });
        }
      }
    })());

  try {
    await device.start();
    // The number of tuners comes from the device, never from a constant.
    const { TunerCount } = await device.discover();
    runtime.set({ tuners: createTunerState(TunerCount) });
    await guide.start();
    poller.start();
    runtime.start();
    http = serve({
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
    }) as Server;
    // Rejects if the port cannot be taken.
    await once(http, "listening");
  } catch (error) {
    await stop();
    throw error;
  }
  http.on("error", (error) => log.error("http_failed", { error }));

  const { address, family, port } = http.address() as AddressInfo;
  const url = `http://${family === "IPv6" ? `[${address}]` : address}:${port}`;
  // The line that says the server is ready, for whatever started it.
  log.info("listening", { url, siteOrigin: config.siteOrigin, version });
  return { url, runtime, stop };
}

/** What `pnpm start` runs. */
async function main(): Promise<void> {
  const log = createLogger({ clock: systemClock });
  try {
    const config = loadConfig(process.env);
    const version = await readVersion();
    if (version === null) log.warn("version_unknown");
    const server = await startServer({ config, log, version });
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        log.info("stopping", { signal });
        void server
          .stop()
          .then(async () => {
            // Only `instrument.ts` starts Sentry, and only with a DSN. Under
            // `pnpm start` it is already loaded; without a DSN, as in tests,
            // nothing waits. At most 4 seconds, well inside the 20 that
            // launchd and the updater give.
            if (!process.env.SENTRY_DSN) return;
            const { flushMonitoring } = await import("./instrument");
            await flushMonitoring(2_000);
          })
          .catch((error: unknown) => log.error("stop_failed", { error }))
          .then(() => process.exit());
      });
    }
  } catch (error) {
    // Settings are said plainly, for the person reading the terminal.
    if (error instanceof ConfigError) console.error(error.message);
    else log.error("start_failed", { error });
    process.exitCode = 1;
  }
}

/**
 * True when this file is what was run, as `pnpm start` does, and not when a
 * test imports it. The path is compared with its links followed, and with or
 * without the extension.
 */
function isEntryPoint(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  return [script, `${script}.ts`].some((path) => {
    try {
      return realpathSync(path) === fileURLToPath(import.meta.url);
    } catch {
      return false;
    }
  });
}

if (isEntryPoint()) await main();
