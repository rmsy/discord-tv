// The site's dev server, for the specs that look at a development page: the
// primitives showcase or a fixture scene. The built site has neither.
//
//     const devServer = useDevServer("/src/ui/showcase.html");
//
//     test("shows every primitive", async ({ page }) => {
//       await page.goto(devServer.origin + "/src/ui/showcase.html");
//     });
import { stripVTControlCharacters } from "node:util";
import { test } from "@playwright/test";
import { answers, run, until } from "./processes";

export interface DevServer {
  /** Such as "http://127.0.0.1:5173", with no slash after it. */
  origin: string;
  /** Stops it and settles once it has gone. Safe to call twice. */
  stop: () => Promise<void>;
}

/**
 * Starts the site's dev server and waits until `path` answers on it.
 *
 * Most specs want `useDevServer`, which starts it before a file's tests and
 * stops it after.
 */
export async function startDevServer(path: string): Promise<DevServer> {
  // Vite itself, not `pnpm dev`: pnpm does not pass the signal that stops it.
  const vite = run("site", [
    "node_modules/vite/bin/vite.js",
    // Vite finds the port and says which, so nothing can take it in between.
    // By number, because "localhost" is two addresses and a port free on one
    // may be someone else's on the other.
    ...["--host", "127.0.0.1", "--port", "0"],
    // Vite refuses a second dev server for the project otherwise, such as
    // one left running in the repo.
    "--bypass-lock",
  ]);
  const origin = await until(
    "The dev server",
    vite,
    () =>
      // The address is in colour, and ends with a slash.
      /Local:\s+(http:\/\/[\d.:]+)/.exec(
        stripVTControlCharacters(vite.said()),
      )?.[1],
  );
  // Vite answers before it has the page ready to serve.
  await until("The dev server", vite, () => answers(origin + path));
  return { origin, stop: vite.stop };
}

/**
 * Starts the site's dev server before the tests of this file (or describe)
 * and stops it after them. Read `origin` inside a test, not beside the call:
 * it is filled in before the first test.
 */
export function useDevServer(path: string): DevServer {
  const devServer = {} as DevServer;
  let started: DevServer | undefined;

  test.beforeAll(async () => {
    // Longer than both of its waits together, so that a slow start fails
    // with what Vite said, and is stopped, rather than with a bare timeout.
    test.setTimeout(200_000);
    started = await startDevServer(path);
    Object.assign(devServer, started);
  });

  test.afterAll(() => started?.stop());

  return devServer;
}
