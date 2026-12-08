// Starting and stopping the programs an end to end test runs beside the
// browser. Each is a process of its own: e2e/ never imports server code.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export interface Running {
  /** The end of everything it has written so far. */
  said: () => string;
  running: () => boolean;
  /** Stops it and settles once it has gone. Safe to call twice. */
  stop: () => Promise<void>;
}

/** How much of what a process wrote is kept: the home server logs every request. */
const SAID_LIMIT = 256 * 1024;
/** How long a process gets to stop by itself. The home server gives ffmpeg 2 s. */
const STOP_MS = 10_000;

/** A folder of the repo, such as "server", as a path. */
export const repoFolder = (folder: string) =>
  fileURLToPath(new URL(`../../${folder}/`, import.meta.url));

/**
 * Runs a script with this Node, in a folder of the repo. With Node itself
 * and not `pnpm exec`, which does not always pass on the signal that stops
 * it.
 */
export function run(
  folder: string,
  args: string[],
  env: Record<string, string> = {},
): Running {
  const child = spawn(process.execPath, args, {
    cwd: repoFolder(folder),
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    // A group of its own, so that what it started can be ended with it.
    detached: true,
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      said = (said + String(chunk)).slice(-SAID_LIMIT);
    });
  }
  /**
   * Ends it and everything it started, at once. The site's server runs a
   * program of its own, which would otherwise be left holding its port.
   */
  const kill = () => {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
    } catch {
      // Nothing of it is left.
    }
  };
  // A test run that is cut short must not leave any of it behind.
  process.once("exit", kill);

  let running = true;
  const stopped = once(child, "exit")
    .catch((error) => void (said += String(error)))
    .then(() => {
      running = false;
      process.off("exit", kill);
    });

  async function stop() {
    // Asked first, so that it stops what it started in its own order.
    child.kill();
    const hung = AbortSignal.timeout(STOP_MS);
    hung.addEventListener("abort", kill);
    await stopped;
    hung.removeEventListener("abort", kill);
    // And whatever it left behind.
    kill();
  }
  return { said: () => said, running: () => running, stop };
}

/**
 * Waits until `ready` gives something, for as long as the process runs.
 *
 * @throws With the end of what the process wrote, when it stops first or
 *   takes longer than a minute and a half. It is stopped by then.
 */
export async function until<T>(
  what: string,
  process: Running,
  ready: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const value = await ready();
    if (value !== undefined) return value;
    if (!process.running() || Date.now() > deadline) {
      await process.stop();
      throw new Error(`${what} did not start:\n${process.said().slice(-2000)}`);
    }
    await sleep(250);
  }
}

/** What the promise gives, or `otherwise` once it has taken longer than `ms`. */
export const within = <T, U>(
  ms: number,
  promise: Promise<T>,
  otherwise: U,
): Promise<T | U> =>
  Promise.race([promise, sleep(ms, otherwise, { ref: false })]);

/** The answer when the address answers well, and nothing otherwise. */
export const answers = (url: string, init: RequestInit = {}) =>
  fetch(url, { signal: AbortSignal.timeout(5_000), ...init }).then(
    (answer) => (answer.ok ? answer : undefined),
    () => undefined,
  );
