import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

test("the fake runs as a process of its own, starts its guide at the time given, takes every control over HTTP and stops on SIGTERM", async () => {
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      fileURLToPath(new URL("./main.ts", import.meta.url)),
      "--guide-time",
      "2026-12-26T11:52:00Z",
    ],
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
    const control = async (call: string, ...args: unknown[]) => {
      const response = await fetch(controlUrl!, {
        method: "POST",
        body: JSON.stringify({ call, args }),
      });
      expect(response.status, call).toBe(200);
      return ((await response.json()) as { result?: unknown }).result;
    };
    const leave = new AbortController();
    // Node closes a reply's connection once nothing refers to the reply, so
    // every stream is kept until the test leaves it.
    const streams: Response[] = [];
    const tune = async (channel: string) => {
      const response = await fetch(`${streamUrl}/auto/v${channel}`, {
        signal: leave.signal,
      });
      streams.push(response);
      return response;
    };
    const errorOf = async (channel: string) =>
      (await tune(channel)).headers.get("X-HDHomeRun-Error");

    const discover = await fetch(`${url}/discover.json`);
    const device = (await discover.json()) as Record<string, string>;
    expect(device).toMatchObject({
      BaseURL: url,
      DeviceAuth: expect.any(String) as unknown,
    });
    const startAuth = device.DeviceAuth!;
    expect(guideUrl).toBe(`${url}/api/xmltv`);
    const guideAt = async (deviceAuth: string) =>
      (await fetch(`${guideUrl}?DeviceAuth=${deviceAuth}`)).text();
    // Moved to 11:52, the guide has a programme at 11:00; the fixture's runs
    // from 05:00 to 13:00 on 2026-12-08.
    const startTime = 'start="20261226110000 +0000"';
    expect(await guideAt(startAuth)).toContain(startTime);

    // A slow tune.
    await control("setTiming", { tuneMs: 150 });
    const started = performance.now();
    const playing = await tune("2.1");
    expect(playing.headers.get("X-HDHomeRun-Resource")).toBe("tuner2");
    expect(performance.now() - started).toBeGreaterThanOrEqual(145);
    await control("setTiming", { tuneMs: 0, noSignalMs: 0 });

    // No signal, and a failed tune.
    await control("setReception", "8.1", "no-signal");
    expect(await errorOf("8.1")).toBe("807 No Video Data");
    await control("setReception", "4.1", "tune-failed");
    expect(await errorOf("4.1")).toBe("806 Tune Failed");

    // Tuners busy as if used at home, until all are in use.
    expect(await control("useAtHome", "5.1", { tuner: 3 })).toBe("tuner3");
    expect(await control("useAtHome", "11.1", { tuner: 0 })).toBe("tuner0");
    expect(await control("useAtHome", "13.1", { tuner: 1 })).toBe("tuner1");
    expect(await control("tuners")).toMatchObject([
      { VctNumber: "11.1", TargetIP: "192.0.2.20" },
      { VctNumber: "13.1", TargetIP: "192.0.2.20" },
      { VctNumber: "2.1", TargetIP: "127.0.0.1" },
      { VctNumber: "5.1", TargetIP: "192.0.2.20" },
    ]);
    expect(await errorOf("21.1")).toBe("805 All Tuners In Use");
    await control("releaseAtHome", "tuner0");
    expect((await tune("21.1")).status).toBe(200);

    // The rest.
    await control("removeChannel", "2.2");
    expect(await errorOf("2.2")).toBe("801 Unknown Channel");
    const deviceAuth = await control("rotateDeviceAuth");
    await control("setGuideTime", "2027-01-01T00:00:00Z");
    expect(await guideAt(String(deviceAuth))).toContain(
      'start="20270101000000 +0000"',
    );
    await control("setGuideFailing", true);
    expect((await fetch(`${guideUrl}?DeviceAuth=x`)).status).toBe(500);
    expect(await control("guideRequests")).toEqual([
      { deviceAuth: startAuth, status: 200 },
      { deviceAuth, status: 200 },
      { deviceAuth: "x", status: 500 },
    ]);
    await control("setUnresponsive", true);
    await expect(
      fetch(`${url}/status.json`, { signal: AbortSignal.timeout(150) }),
    ).rejects.toThrow();
    await control("reset");
    expect(await control("guideRequests")).toEqual([]);
    expect(await guideAt(startAuth)).toContain(startTime);
    expect(await control("tuners")).toMatchObject([
      { VctNumber: "21.1" },
      { Resource: "tuner1" },
      { VctNumber: "2.1" },
      { Resource: "tuner3" },
    ]);

    leave.abort();
    child.kill("SIGTERM");
    expect(await exited).toEqual([0, null]);
    await expect(fetch(`${url}/discover.json`)).rejects.toThrow();
  } finally {
    child.kill("SIGKILL");
  }
}, 120_000);
