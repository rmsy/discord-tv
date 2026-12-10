import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TuneFailure } from "@discord-tv/shared";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { deviceStatusSchema, type DeviceLineupEntry } from "../core";
import {
  ensureSamples,
  fixture,
  startFakeDevice,
  type FakeDevice,
} from "../testing";
import {
  createDeviceClient,
  BLOCKED_HINT,
  DEVICE_TIMEOUTS,
  DeviceError,
  tuneFailureOf,
  tunerInUse,
  type DeviceClient,
  type DeviceStream,
  type DeviceTimeouts,
} from "./client";

/** For a device that is not going to answer, so the wait is short. */
const SHORT: DeviceTimeouts = { jsonMs: 40, streamMs: 100 };

let fake: FakeDevice;
/** Waits as long as the server does: nothing that should work is hurried. */
let client: DeviceClient;
/** Gives up after `SHORT`. Only for what is meant to go unanswered. */
let impatient: DeviceClient;
let stopped: AbortController;
let stubs: Server[];

beforeAll(() => ensureSamples(), 120_000);
beforeEach(async () => {
  fake = await startFakeDevice();
  stopped = new AbortController();
  client = clientOf(fake.url, fake.streamUrl);
  impatient = clientOf(fake.url, fake.streamUrl, SHORT);
  stubs = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  stopped.abort();
  await fake.stop();
  for (const stub of stubs) {
    stub.close();
    stub.closeAllConnections();
  }
});

/**
 * Makes every request fail as fetch does when the connection is refused with
 * EHOSTUNREACH: by a device that is off, or by macOS keeping this process off
 * the home network (issue 313). Neither can be brought about in a test.
 */
function refuseAsUnreachableHost(): void {
  vi.spyOn(globalThis, "fetch").mockRejectedValue(
    new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect EHOSTUNREACH"), {
        code: "EHOSTUNREACH",
      }),
    }),
  );
}

function clientOf(
  deviceUrl: string,
  deviceStreamUrl: string,
  timeouts?: Partial<DeviceTimeouts>,
): DeviceClient {
  return createDeviceClient({
    deviceUrl,
    deviceStreamUrl,
    timeouts,
    signal: stopped.signal,
  });
}

/** A device that answers every request the same way. */
async function stubDevice(
  answer: (res: ServerResponse) => void,
): Promise<string> {
  const stub = createServer((_, res) => answer(res));
  stubs.push(stub);
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  return `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
}

/** An address where nothing listens. */
async function deadAddress(): Promise<string> {
  const gone = await startFakeDevice();
  await gone.stop();
  return gone.url;
}

/** Waits for what the device does a moment after it is asked. */
const eventually = (check: () => void) =>
  vi.waitFor(check, { timeout: 10_000, interval: 10 });

const noTunerInUse = () =>
  eventually(() => expect(fake.tuners().some(tunerInUse)).toBe(false));

const CALLS = [
  ["discover.json", (c: DeviceClient) => c.discover()],
  ["lineup.json", (c: DeviceClient) => c.lineup()],
  ["status.json", (c: DeviceClient) => c.status()],
  ["lineup_status.json", (c: DeviceClient) => c.lineupStatus()],
] as const;

describe("discover.json", () => {
  test("says how many tuners the device has, and its DeviceAuth", async () => {
    const real = JSON.parse(fixture("discover.json")) as { TunerCount: number };

    expect(await client.discover()).toMatchObject({
      TunerCount: real.TunerCount,
      DeviceAuth: fake.deviceAuth,
      ModelNumber: "HDFX-4K",
    });
  });

  test("is asked every time, so a new DeviceAuth is seen", async () => {
    await client.discover();
    const rotated = fake.rotateDeviceAuth();

    expect((await client.discover()).DeviceAuth).toBe(rotated);
  });
});

describe("the lineup", () => {
  test("is every channel the device has, hidden ones included", async () => {
    const real = JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[];

    const lineup = await client.lineup();

    // The device writes each URL from the address it was asked on.
    const withoutUrl = (channel: DeviceLineupEntry): DeviceLineupEntry => ({
      ...channel,
      URL: undefined,
    });
    expect(lineup.map(withoutUrl)).toEqual(real.map(withoutUrl));
    // What the device leaves out stays left out: nothing is made zero.
    expect(lineup.filter((channel) => "DRM" in channel)).toHaveLength(
      real.filter((channel) => channel.DRM).length,
    );
  });

  test("follows what the device has now", async () => {
    const [first] = await client.lineup();
    fake.removeChannel(first!.GuideNumber);

    const lineup = await client.lineup();

    expect(lineup.map((channel) => channel.GuideNumber)).not.toContain(
      first!.GuideNumber,
    );
  });
});

describe("lineup_status.json", () => {
  test("says the device is not scanning, as the real one did", async () => {
    expect(JSON.parse(fixture("lineup_status.json"))).toHaveProperty(
      "ScanInProgress",
      0,
    );

    expect(await client.lineupStatus()).toMatchObject({ ScanInProgress: 0 });
  });

  test("says when it is, and one without the field is taken as it comes", async () => {
    const scanning = await stubDevice((res) =>
      res.end('{"ScanInProgress":1,"Progress":50,"Found":12}'),
    );
    const without = await stubDevice((res) => res.end('{"ScanPossible":1}'));

    expect(await clientOf(scanning, scanning).lineupStatus()).toMatchObject({
      ScanInProgress: 1,
    });
    expect(
      (await clientOf(without, without).lineupStatus()).ScanInProgress,
    ).toBeUndefined();
  });
});

describe("status.json", () => {
  test("has every tuner, and none in use while nothing plays", async () => {
    const { TunerCount } = await client.discover();

    const tuners = await client.status();

    expect(tuners).toHaveLength(TunerCount);
    expect(tuners.some(tunerInUse)).toBe(false);
  });

  test("shows a tuner taken at home, with its channel and who has it", async () => {
    const resource = fake.useAtHome("5.1", { targetIp: "[fe80::20]" });

    const inUse = (await client.status()).filter(tunerInUse);

    expect(inUse).toEqual([
      expect.objectContaining({
        Resource: resource,
        VctNumber: "5.1",
        TargetIP: "[fe80::20]",
      }),
    ]);
  });

  test.each([
    ["status-idle.json", []],
    ["status-one-in-use.json", ["tuner2"]],
    ["status-all-in-use.json", ["tuner0", "tuner1", "tuner2", "tuner3"]],
    // Tuned by frequency: no VctNumber, and in use all the same.
    ["status-empty-frequency-attempt.json", ["tuner0"]],
    ["status-ipv6-client.json", ["tuner2", "tuner3"]],
  ])("in %s the tuners in use are %j", (name, expected) => {
    const tuners = deviceStatusSchema.parse(JSON.parse(fixture(name)));

    expect(tuners.filter(tunerInUse).map((tuner) => tuner.Resource)).toEqual(
      expected,
    );
  });
});

describe("a device that does not answer as it should", () => {
  test.each(CALLS)(
    "%s is given up on when the device accepts and says nothing",
    async (file, call) => {
      fake.setUnresponsive(true);

      await expect(call(impatient)).rejects.toMatchObject({
        name: "DeviceError",
        code: "unreachable",
        message: `The device at ${fake.url} did not answer ${file} within ${SHORT.jsonMs} ms`,
      });
    },
  );

  test.each(CALLS)(
    "%s says so when nothing is at the device's address",
    async (file, call) => {
      const url = await deadAddress();

      await expect(call(clientOf(url, url))).rejects.toMatchObject({
        name: "DeviceError",
        code: "unreachable",
        message: `The device at ${url} did not answer ${file} (ECONNREFUSED)`,
      });
    },
  );

  test.each(CALLS)(
    "%s says what to try when the host cannot be reached",
    async (file, call) => {
      refuseAsUnreachableHost();

      await expect(call(client)).rejects.toMatchObject({
        name: "DeviceError",
        code: "unreachable",
        message: `The device at ${fake.url} did not answer ${file} (EHOSTUNREACH). ${BLOCKED_HINT}`,
      });
    },
  );

  test.each(CALLS)(
    "%s that is cut off half way is unreachable",
    async (_, call) => {
      const url = await stubDevice((res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.write('[{"Resource":');
        setTimeout(() => res.destroy(), 20);
      });

      await expect(call(clientOf(url, url))).rejects.toMatchObject({
        name: "DeviceError",
        code: "unreachable",
      });
    },
  );

  test.each(CALLS)(
    "%s answered with an error is unexpected",
    async (file, call) => {
      const url = await stubDevice((res) => res.writeHead(500).end("oops"));

      await expect(call(clientOf(url, url))).rejects.toMatchObject({
        name: "DeviceError",
        code: "unexpected",
        message: `The device answered ${file} with 500`,
      });
    },
  );

  test.each(CALLS)("%s that is not JSON is unexpected", async (file, call) => {
    const url = await stubDevice((res) => res.end("<html>Not the device"));

    await expect(call(clientOf(url, url))).rejects.toMatchObject({
      name: "DeviceError",
      code: "unexpected",
      message: `The device answered ${file} with something that is not JSON`,
    });
  });

  test.each(CALLS)("%s of another shape is unexpected", async (_, call) => {
    const url = await stubDevice((res) =>
      res.end('{"TunerCount":"four","ScanInProgress":"yes"}'),
    );

    await expect(call(clientOf(url, url))).rejects.toMatchObject({
      name: "DeviceError",
      code: "unexpected",
    });
  });

  test("an answer that is wrong never puts DeviceAuth in the error", async () => {
    const url = await stubDevice((res) =>
      res.end('{"TunerCount":0,"DeviceAuth":"SecretDeviceAuth00000000"}'),
    );

    const asking = expect(clientOf(url, url).discover()).rejects;

    await asking.toThrow("TunerCount");
    await asking.not.toThrow("SecretDeviceAuth00000000");
  });

  test("a call ended as the server stops is not blamed on the device", async () => {
    fake.setUnresponsive(true);
    const asking = expect(client.status()).rejects.toMatchObject({
      name: "AbortError",
    });

    stopped.abort();

    await asking;
  });
});

describe("opening a channel's stream", () => {
  let stream: DeviceStream | undefined;
  afterEach(() => stream?.close());

  test("gives the device's reply itself, with the tuner's name", async () => {
    stream = await client.openStream("2.1");

    expect(stream.response.status).toBe(200);
    expect(stream.response.headers.get("Content-Type")).toBe("video/mpeg");
    expect(stream.resource).toBe(
      stream.response.headers.get("X-HDHomeRun-Resource"),
    );
    expect(stream.resource).toMatch(/^tuner\d$/);
    expect(stream.body).toBe(stream.response.body);
    expect(fake.tuners().filter(tunerInUse)).toEqual([
      expect.objectContaining({ Resource: stream.resource, VctNumber: "2.1" }),
    ]);
  });

  test("the stream keeps coming for longer than the wait for its reply", async () => {
    const streamMs = 1_000;
    stream = await clientOf(fake.url, fake.streamUrl, { streamMs }).openStream(
      "2.1",
    );
    const until = performance.now() + streamMs * 1.5;
    let received = 0;

    for await (const chunk of stream.body) {
      // Every packet of a transport stream starts with this byte.
      if (received === 0) expect(chunk[0]).toBe(0x47);
      received += chunk.length;
      if (performance.now() > until) break;
    }

    expect(received).toBeGreaterThan(20_000);
  });

  test("is asked of the stream address, which is not port 5004 of the device", async () => {
    expect(new URL(fake.streamUrl).port).not.toBe("5004");
    // Its streams are at the fake's JSON address, where there are none.
    const wrong = clientOf(fake.url, fake.url);

    await expect(wrong.openStream("2.1")).rejects.toMatchObject({
      code: "tune_failed",
      status: 404,
    });
    stream = await client.openStream("2.1");
    expect(stream.response.url).toBe(`${fake.streamUrl}/auto/v2.1`);
  });

  test("closing frees the tuner, and can be asked twice", async () => {
    stream = await client.openStream("2.1");

    stream.close();
    stream.close();

    await noTunerInUse();
  });

  test("the caller's signal closes a stream that is open", async () => {
    const leave = new AbortController();
    stream = await client.openStream("2.1", { signal: leave.signal });

    leave.abort();

    await noTunerInUse();
  });

  test("every stream is closed as the server stops", async () => {
    stream = await client.openStream("2.1");
    const second = await client.openStream("5.1");

    stopped.abort();

    await noTunerInUse();
    second.close();
  });

  test("all tuners in use is the contract's all_tuners_busy", async () => {
    const { TunerCount } = await client.discover();
    for (let tuner = 0; tuner < TunerCount; tuner++) fake.useAtHome("5.1");

    await expect(client.openStream("2.1")).rejects.toMatchObject({
      name: "TuneError",
      code: "all_tuners_busy",
      status: 503,
      deviceError: "805 All Tuners In Use",
      message:
        "The device answered the request for 2.1 with 503 (805 All Tuners In Use)",
    });
  });

  test("no signal is the contract's no_signal, and leaves the tuner free", async () => {
    fake.setReception("8.1", "no-signal");
    fake.setTiming({ noSignalMs: 5 });

    await expect(client.openStream("8.1")).rejects.toMatchObject({
      name: "TuneError",
      code: "no_signal",
      status: 503,
      deviceError: "807 No Video Data",
    });
    await noTunerInUse();
  });

  test.each([
    [
      "a tune the device says failed",
      "2.1",
      "tune-failed",
      503,
      "806 Tune Failed",
    ],
    // The server never asks for these two. Were it to, this is the answer.
    [
      "a protected channel",
      "104.1",
      "ok",
      503,
      "811 Content Protection Required",
    ],
    [
      "a channel the device does not have",
      "999.9",
      "ok",
      404,
      "801 Unknown Channel",
    ],
  ] as const)(
    "%s is the contract's tune_failed",
    async (_, channel, reception, status, deviceError) => {
      fake.setReception(channel, reception);

      await expect(client.openStream(channel)).rejects.toMatchObject({
        name: "TuneError",
        code: "tune_failed",
        status,
        deviceError,
      });
      await noTunerInUse();
    },
  );

  test("a connection the device drops is tune_failed", async () => {
    fake.setReception("2.1", "dropped");

    await expect(client.openStream("2.1")).rejects.toMatchObject({
      name: "TuneError",
      code: "tune_failed",
      status: null,
      deviceError: null,
      cause: { code: "unreachable" },
    });
  });

  test("a device that never replies is given up on, tune_failed, and its tuner is let go", async () => {
    fake.setReception("2.1", "silent");

    await expect(impatient.openStream("2.1")).rejects.toMatchObject({
      name: "TuneError",
      code: "tune_failed",
      status: null,
      // The address that was asked, which is not the one the JSON is at.
      message: `The device at ${fake.streamUrl} did not answer the request for 2.1 within ${SHORT.streamMs} ms`,
    });
    await noTunerInUse();
  });

  test("the wait for a reply is longer than the device takes to say no signal", () => {
    // 10 seconds on the real device (docs/findings/device.md).
    expect(DEVICE_TIMEOUTS.streamMs).toBeGreaterThan(10_000);
  });

  test("a stream address where nothing listens is tune_failed", async () => {
    const dead = await deadAddress();

    await expect(
      clientOf(fake.url, dead).openStream("2.1"),
    ).rejects.toMatchObject({
      name: "TuneError",
      code: "tune_failed",
      status: null,
      message: `The device at ${dead} did not answer the request for 2.1 (ECONNREFUSED)`,
      cause: { code: "unreachable" },
    });
  });

  test("a stream the host cannot be reached for says what to try", async () => {
    refuseAsUnreachableHost();

    await expect(client.openStream("2.1")).rejects.toMatchObject({
      name: "TuneError",
      code: "tune_failed",
      message: `The device at ${fake.streamUrl} did not answer the request for 2.1 (EHOSTUNREACH). ${BLOCKED_HINT}`,
    });
  });

  test("a caller's reason comes back as it is, even one that looks like the device's", async () => {
    fake.setReception("2.1", "silent");
    const leave = new AbortController();
    const reason = new DeviceError("unreachable", "The caller's own");
    const asking = expect(
      client.openStream("2.1", { signal: leave.signal }),
    ).rejects.toBe(reason);
    await eventually(() => expect(fake.tuners().some(tunerInUse)).toBe(true));

    leave.abort(reason);

    await asking;
  });

  test("a caller who gives up before the reply gets their own reason back, and the tuner is let go", async () => {
    fake.setReception("2.1", "silent");
    const leave = new AbortController();
    const asking = expect(
      client.openStream("2.1", { signal: leave.signal }),
    ).rejects.toThrow("The viewer left");
    await eventually(() => expect(fake.tuners().some(tunerInUse)).toBe(true));

    leave.abort(new Error("The viewer left"));

    await asking;
    await noTunerInUse();
  });

  test.each(["", "2.1/../../discover.json", "2.1?x=1"])(
    "%j is not a channel number, and the device is not asked",
    async (channel) => {
      const asked = vi.fn();
      const url = await stubDevice((res) => {
        asked();
        res.end();
      });

      await expect(
        clientOf(url, url).openStream(channel),
      ).rejects.toMatchObject({
        name: "TuneError",
        code: "tune_failed",
        status: null,
      });
      expect(asked).not.toHaveBeenCalled();
    },
  );
});

describe("the contract's code for a refused stream", () => {
  interface Recorded {
    request: string;
    status: number;
    headers: Record<string, string>;
  }
  const refused = (
    JSON.parse(fixture("responses.json")) as { streams: Recorded[] }
  ).streams.filter((reply) => reply.status !== 200);

  /** The mapping docs/findings/device.md settled on, reply by reply. */
  const FOUND: Record<string, TuneFailure["error"]> = {
    "805 All Tuners In Use": "all_tuners_busy",
    "807 No Video Data": "no_signal",
    "804 Tuner In Use": "tune_failed",
    "801 Unknown Channel": "tune_failed",
    "811 Content Protection Required": "tune_failed",
    "no header": "tune_failed",
  };

  test.each(
    refused.map((reply) => [
      reply.request,
      reply.headers["X-HDHomeRun-Error"] ?? null,
    ]),
  )("what the real device answered %s with, %j", (_, deviceError) => {
    const expected = FOUND[deviceError ?? "no header"];

    expect(expected, "a reply the findings do not cover").toBeDefined();
    expect(tuneFailureOf(deviceError)).toBe(expected);
  });

  test.each([
    [null, "tune_failed"],
    ["", "tune_failed"],
    ["All Tuners In Use", "tune_failed"],
    ["8050 Something New", "tune_failed"],
    ["805", "all_tuners_busy"],
    ["807 no video data", "no_signal"],
  ] as const)("%j is %s", (deviceError, expected) => {
    expect(tuneFailureOf(deviceError)).toBe(expected);
  });
});
