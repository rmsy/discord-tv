// The home server as a process of its own, as `pnpm start` runs it, for the
// tests that need the real entry point: its settings read from the
// environment, its signals, `--import ./instrument.ts`.
//
//     const server = await startHomeServer({ fake });
//     onTestFinished(() => server.stop());
//     await fetch(`${server.url}/nothing-here`);
//
// `startTestServer` in `harness.ts` is quicker and gives the test the
// server's clock and runtime; use this one only for what that cannot show.
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import type { FakeDevice } from "./fake-device";
import { testSettings } from "./harness";

type HomeServerChild = ChildProcessByStdio<null, Readable, Readable>;

/** Where `index.ts` is, and so where `pnpm start` runs it from. */
const SERVER_DIR = dirname(import.meta.dirname);

/**
 * A port nothing listens on now, for a server started as its own process:
 * the server does not take 0. Another process can still take it before the
 * server does, which `startHomeServer` allows for.
 */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * Starts `index.ts` as `pnpm start` does, with these settings and no others
 * from the test's own environment but `PATH`. Its output is the caller's to
 * read: both pipes must be read or it stops once they fill.
 *
 * @param options.instrument Loads `instrument.ts` first, as `pnpm start`
 *   does. Sentry starts only if `env` holds a `SENTRY_DSN`.
 */
export function spawnHomeServer(
  env: Record<string, string>,
  { instrument = false }: { instrument?: boolean } = {},
): HomeServerChild {
  const imports = instrument ? ["--import", "./instrument.ts"] : [];
  return spawn(process.execPath, ["--import", "tsx", ...imports, "index.ts"], {
    cwd: SERVER_DIR,
    env: { PATH: process.env.PATH, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export interface HomeServer {
  /** Its `listening` line, read back. */
  listening: Record<string, unknown>;
  /** Where it listens, from that line. */
  url: string;
  /** Every line it has logged so far, read back. */
  entries: Record<string, unknown>[];
  /** What it has written to stderr so far. */
  said: () => string;
  /** Its exit code once it has stopped, or null if a signal stopped it. */
  exited: Promise<number | null>;
  /**
   * Sends `signal` unless it has already stopped, waits for it to and deletes
   * the temp folder. Safe to call twice.
   */
  stop: (signal?: NodeJS.Signals) => Promise<void>;
}

/**
 * Starts `index.ts` on `fake` with the test settings of `startTestServer`, a
 * temp folder of its own and a free port on `127.0.0.1`, and resolves once it
 * listens and has logged every event in `waitFor`. Rejects, with nothing left
 * running and what it said, if it stops before then or takes over 20 seconds.
 *
 * @param options.env Settings that differ from those, by their names in the
 *   environment, such as `GUIDE_URL` or `SENTRY_DSN`.
 * @param options.instrument As for `spawnHomeServer`.
 * @param options.waitFor Events to wait for besides `listening`, such as
 *   `guide_download_failed`.
 */
export async function startHomeServer(options: {
  fake: FakeDevice;
  env?: Record<string, string>;
  instrument?: boolean;
  waitFor?: string[];
}): Promise<HomeServer> {
  const folder = await mkdtemp(join(tmpdir(), "discord-tv-start-"));
  const start = () => startOnce(options, folder);
  try {
    // The port was taken between `freePort` and the server: once more.
    return await start().catch((error: unknown) => {
      if (error instanceof PortTaken) return start();
      throw error;
    });
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

class PortTaken extends Error {}

/** Long enough for a slow machine, and shorter than the tests that wait. */
const START_LIMIT_MS = 20_000;

function readLogLine(line: string): Record<string, unknown> | undefined {
  try {
    const entry: unknown = JSON.parse(line);
    if (typeof entry === "object" && entry !== null) {
      return entry as Record<string, unknown>;
    }
  } catch {
    // Not a log line.
  }
  return undefined;
}

async function startOnce(
  {
    fake,
    env = {},
    instrument,
    waitFor = [],
  }: Parameters<typeof startHomeServer>[0],
  folder: string,
): Promise<HomeServer> {
  const child = spawnHomeServer(
    {
      ...testSettings(fake, folder),
      HOST: "127.0.0.1",
      PORT: String(await freePort()),
      ...env,
    },
    { instrument },
  );
  // Once its output is all read too, so that its last line is in `entries`.
  const exited = once(child, "close").then(([code]) => code as number | null);
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => (stderr += chunk));

  // Every line is read as it comes, so stdout never fills. A line that is
  // not a log line is kept only to show if it does not start.
  const output: string[] = [];
  const entries: Record<string, unknown>[] = [];
  const waiting = new Set(["listening", ...waitFor]);
  const ready = new Promise<void>((resolve) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      output.push(line);
      const entry = readLogLine(line);
      if (entry === undefined) return;
      entries.push(entry);
      waiting.delete(String(entry.event));
      if (waiting.size === 0) resolve();
    });
  });
  const failure = () =>
    `It did not log ${[...waiting].join(", ")}:\n` +
    [...output, stderr].join("\n");
  const stopped = exited.then(() => {
    const failed = entries.find(({ event }) => event === "start_failed");
    const { code } = (failed?.error ?? {}) as { code?: unknown };
    const taken = code === "EADDRINUSE" && env.PORT === undefined;
    throw taken ? new PortTaken(failure()) : new Error(failure());
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(failure())), START_LIMIT_MS);
  });
  try {
    await Promise.race([ready, stopped, late]);
  } catch (error) {
    // Nothing is left running, whatever went wrong.
    child.kill("SIGKILL");
    await exited;
    throw error;
  } finally {
    clearTimeout(timer);
  }

  const listening = entries.find(({ event }) => event === "listening") ?? {};
  return {
    listening,
    url: String(listening.url),
    entries,
    said: () => stderr,
    exited,
    stop: async (signal = "SIGTERM") => {
      child.kill(signal);
      await exited;
      await rm(folder, { recursive: true, force: true });
    },
  };
}
