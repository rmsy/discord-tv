import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { expect, test } from "vitest";

test("the fake runs as a process of its own, takes controls over HTTP and stops on SIGTERM", async () => {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", fileURLToPath(new URL("./main.ts", import.meta.url))],
    {
      // tsx is a dependency of the server package, so it resolves from there.
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const exited = once(child, "exit");
  try {
    // If the process dies before it is ready, its exit is what arrives.
    const [line] = (await Promise.race([
      once(createInterface(child.stdout), "line"),
      exited,
    ])) as unknown[];
    expect(line, "the first line the process prints").toBeTypeOf("string");
    const { url, streamUrl, guideUrl, controlUrl } = JSON.parse(
      line as string,
    ) as Record<string, string>;

    const discover = await fetch(`${url}/discover.json`);
    expect(await discover.json()).toMatchObject({ BaseURL: url });
    expect(guideUrl).toBe(`${url}/api/xmltv`);

    const taken = await fetch(controlUrl!, {
      method: "POST",
      body: JSON.stringify({ call: "useAtHome", args: ["5.1"] }),
    });
    expect(await taken.json()).toEqual({ result: "tuner2" });

    const stream = await fetch(`${streamUrl}/auto/v2.1`);
    expect(stream.headers.get("X-HDHomeRun-Resource")).toBe("tuner3");

    child.kill("SIGTERM");
    expect(await exited).toEqual([0, null]);
    await expect(fetch(`${url}/discover.json`)).rejects.toThrow();
  } finally {
    child.kill("SIGKILL");
  }
}, 120_000);
