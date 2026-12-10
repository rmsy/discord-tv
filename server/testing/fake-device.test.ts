import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request, type IncomingMessage } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer, text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import {
  startFakeDevice,
  type FakeDevice,
  type TunerStatus,
} from "./fake-device";
import { fixture } from "./fixtures";
import { probeStreams } from "./probe";
import { ensureSamples } from "./samples";
import { judgeLogo } from "../guide/logos";

interface RecordedReply {
  request: string;
  status: number;
  headers: Record<string, string>;
}
const RECORDED = JSON.parse(fixture("responses.json")) as {
  json: RecordedReply;
  guide: RecordedReply;
  streams: RecordedReply[];
};

/** The reply the real device gave to `request`, from `responses.json`. */
function recorded(request: string, error?: string): RecordedReply {
  const reply = RECORDED.streams.find(
    (stream) =>
      stream.request === request &&
      stream.headers["X-HDHomeRun-Error"] === error,
  );
  if (!reply) throw new Error(`No recorded reply to ${request}`);
  return reply;
}

/** Expects every header the real device sent, apart from the ones named. */
function expectHeaders(
  response: Response,
  { headers }: RecordedReply,
  except: string[] = [],
): void {
  for (const [name, value] of Object.entries(headers)) {
    if (name === "Date" || except.includes(name)) continue;
    expect(response.headers.get(name), name).toBe(value);
  }
  expect(response.headers.get("Date")).not.toBeNull();
}

const PLACEHOLDER = "http://hdhr-1234abcd.local";

/** The captured guide as the fake sends it: its logos point at the fake. */
const servedGuide = (): string =>
  fixture("guide.xml").replaceAll(
    "https://img.hdhomerun.com/channels/",
    `${fake.url}/channels/`,
  );

let fake: FakeDevice;
let leave: AbortController;
/**
 * Node closes a reply's connection once nothing refers to the reply, which
 * would free its tuner in the middle of a test. Every stream is kept here
 * until the test ends.
 */
let streams: Response[];

beforeAll(() => ensureSamples(), 120_000);
beforeEach(async () => {
  fake = await startFakeDevice();
  leave = new AbortController();
  streams = [];
});
afterEach(async () => {
  leave.abort();
  await fake.stop();
});

/** Asks for a stream. The connection stays open until the test ends. */
async function tune(path: string): Promise<Response> {
  const response = await fetch(`${fake.streamUrl}${path}`, {
    signal: leave.signal,
  });
  streams.push(response);
  return response;
}

async function status(): Promise<TunerStatus[]> {
  const response = await fetch(`${fake.url}/status.json`);
  return (await response.json()) as TunerStatus[];
}

async function statusText(): Promise<string> {
  return (await fetch(`${fake.url}/status.json`)).text();
}

/** Waits until `status.json` says what the test is waiting for. */
function statusWhen(
  ready: (tuners: TunerStatus[]) => boolean,
): Promise<TunerStatus[]> {
  return vi.waitUntil(
    async () => {
      const tuners = await status();
      return ready(tuners) && tuners;
    },
    { interval: 5, timeout: 2_000 },
  );
}

/**
 * A reply as it is on the wire. fetch cannot send its own Host header, and it
 * unpacks gzip.
 */
async function rawGet(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ headers: IncomingMessage["headers"]; body: Buffer }> {
  const [response] = (await once(
    request(url, { headers }).end(),
    "response",
  )) as [IncomingMessage];
  return { headers: response.headers, body: await buffer(response) };
}

const inUse = (tuner: TunerStatus) => Object.keys(tuner).length > 1;

/** A stream's bytes as they arrive. */
function bytesOf(response: Response): AsyncIterable<Uint8Array> {
  return response.body as AsyncIterable<Uint8Array>;
}

describe("the JSON endpoints", () => {
  test("discover.json is the real reply, with the fake's own addresses", async () => {
    const response = await fetch(`${fake.url}/discover.json`);
    const body = await response.text();

    expect(response.status).toBe(200);
    expectHeaders(response, RECORDED.json);
    expect(response.headers.get("Content-Length")).toBe(`${body.length}`);
    expect(body.replaceAll(fake.url, PLACEHOLDER)).toBe(
      fixture("discover.json"),
    );
  });

  test.each([
    ["/lineup.json", "lineup.json"],
    ["/lineup.json?show=all&tuning", "lineup-show-all-tuning.json"],
  ])(
    "%s is the real lineup, with the fake's stream addresses",
    async (path, name) => {
      const response = await fetch(`${fake.url}${path}`);
      const body = await response.text();

      expect(response.status).toBe(200);
      expectHeaders(response, RECORDED.json);
      expect(response.headers.get("Content-Length")).toBeNull();
      expect(response.headers.get("Transfer-Encoding")).toBeNull();
      expect(body.replaceAll(fake.streamUrl, `${PLACEHOLDER}:5004`)).toBe(
        fixture(name),
      );
    },
  );

  test("lineup_status.json is the real reply", async () => {
    const response = await fetch(`${fake.url}/lineup_status.json`);

    expectHeaders(response, RECORDED.json);
    expect(response.headers.get("Content-Length")).toBeNull();
    expect(await response.text()).toBe(fixture("lineup_status.json"));
  });

  test("status.json with nothing playing is the real idle reply", async () => {
    const response = await fetch(`${fake.url}/status.json`);
    const body = await response.text();

    expectHeaders(response, RECORDED.json);
    expect(response.headers.get("Content-Length")).toBe(`${body.length}`);
    expect(body).toBe(fixture("status-idle.json"));
  });

  test("addresses follow the name the device was asked by", async () => {
    const { body } = await rawGet(`${fake.url}/discover.json`, {
      Host: "hdhr-1234abcd.local",
    });

    expect(body.toString("utf8")).toBe(fixture("discover.json"));
  });

  test("anything else is not found", async () => {
    const response = await fetch(`${fake.url}/auto/v2.1`);

    expect(response.status).toBe(404);
  });

  test("a request that cannot be read is not found, and the fake carries on", async () => {
    for (const url of [fake.url, fake.streamUrl]) {
      const { port } = new URL(url);
      const socket = connect(Number(port), "127.0.0.1");
      socket.end("GET // HTTP/1.1\r\nHost: a b\r\n\r\n");

      expect((await text(socket)).split("\r\n")[0]).toBe(
        "HTTP/1.1 404 Not Found",
      );
    }
    expect((await fetch(`${fake.url}/discover.json`)).status).toBe(200);
    expect((await tune("/auto/v2.1")).status).toBe(200);
  });
});

describe("streams", () => {
  test("a channel plays, and names its tuner", async () => {
    const response = await tune("/auto/v2.1");

    expect(response.status).toBe(200);
    expectHeaders(response, recorded("GET /auto/v2.1"));
    expect(response.headers.get("X-HDHomeRun-Resource")).toBe("tuner2");
    expect(response.headers.get("Content-Length")).toBeNull();
    expect(response.headers.get("Transfer-Encoding")).toBeNull();
    for await (const chunk of bytesOf(response)) {
      expect(chunk[0]).toBe(0x47);
      break;
    }
  });

  test("status.json shows the tuner as the real device does, until the client leaves", async () => {
    await tune("/auto/v2.1");

    const [tuner] = (await status()).filter(inUse);
    const [real] = (
      JSON.parse(fixture("status-one-in-use.json")) as TunerStatus[]
    ).filter(inUse);
    expect(Object.keys(tuner!)).toEqual(Object.keys(real!));
    expect(tuner).toMatchObject({
      Resource: "tuner2",
      VctNumber: "2.1",
      VctName: "KDTN-DT",
      Frequency: 563000000,
      SymbolQualityPercent: 100,
      TargetIP: "127.0.0.1",
    });

    leave.abort();
    await statusWhen((tuners) => !tuners.some(inUse));
    expect(await statusText()).toBe(fixture("status-idle.json"));
  });

  test("MPEG-2 channels play the MPEG-2 sample and H.264 channels the H.264 one", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fake-device-"));
    const codecOf = async (channel: string) => {
      const response = await tune(`/auto/v${channel}`);
      const chunks: Uint8Array[] = [];
      let length = 0;
      for await (const chunk of bytesOf(response)) {
        chunks.push(chunk);
        length += chunk.length;
        if (length > 100_000) break;
      }
      const path = join(dir, `${channel}.ts`);
      await writeFile(path, Buffer.concat(chunks));
      return (await probeStreams(path))[0]?.codec_name;
    };

    try {
      expect(await codecOf("2.1")).toBe("mpeg2video");
      expect(await codecOf("23.4")).toBe("h264");
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  test("a stream arrives at the speed it plays, not all at once", async () => {
    const response = await tune("/auto/v2.1");
    let received = 0;
    const reading = (async () => {
      for await (const chunk of bytesOf(response)) received += chunk.length;
    })().catch(() => undefined);

    await sleep(500);
    leave.abort();
    await reading;

    // The sample is about 210 000 bytes a second.
    expect(received).toBeGreaterThan(20_000);
    expect(received).toBeLessThan(500_000);
  });

  test("a fake that has been reset hands out tuners as a fresh one does", async () => {
    await tune("/auto/v2.1");
    leave.abort();
    await statusWhen((tuners) => !tuners.some(inUse));
    leave = new AbortController();

    fake.reset();

    const response = await tune("/auto/v2.1");
    expect(response.headers.get("X-HDHomeRun-Resource")).toBe("tuner2");
  });

  test("tuners are not handed out lowest first", async () => {
    const tuners: (string | null)[] = [];
    for (const channel of ["2.1", "4.1", "5.1", "11.1"]) {
      const response = await tune(`/auto/v${channel}`);
      tuners.push(response.headers.get("X-HDHomeRun-Resource"));
    }

    expect(tuners).toEqual(["tuner2", "tuner3", "tuner0", "tuner1"]);
  });

  test("a fifth request is refused at once, even for a channel that is playing", async () => {
    for (const channel of ["2.1", "4.1", "5.1", "11.1"]) {
      await tune(`/auto/v${channel}`);
    }

    const real = recorded("GET /auto/v13.1", "805 All Tuners In Use");
    for (const channel of ["13.1", "2.1"]) {
      const response = await tune(`/auto/v${channel}`);
      expect(response.status).toBe(real.status);
      expectHeaders(response, real);
      expect(await response.text()).toBe("");
    }
    expect(
      Object.keys((await status())[0]!),
      "the same fields as the real device with all four in use",
    ).toEqual(
      Object.keys(
        (JSON.parse(fixture("status-all-in-use.json")) as TunerStatus[])[0]!,
      ),
    );
  });

  test("a named tuner that is busy is refused with 804", async () => {
    await tune("/tuner0/v2.1");

    const response = await tune("/tuner0/v13.1");

    const real = recorded("GET /tuner0/v13.1", "804 Tuner In Use");
    expect(response.status).toBe(real.status);
    expectHeaders(response, real);
  });

  test.each([
    ["/auto/v999.9", "801 Unknown Channel"],
    ["/auto/nonsense", undefined],
    ["/tuner9/v2.1", undefined],
  ])("%s is not found, as on the real device", async (path, error) => {
    const response = await tune(path);

    const real = recorded(`GET ${path}`, error);
    expect(response.status).toBe(404);
    expectHeaders(response, real);
    expect(response.headers.get("X-HDHomeRun-Error")).toBe(error ?? null);
    expect((await status()).some(inUse)).toBe(false);
  });

  test("a protected channel is refused with 811 after holding a tuner", async () => {
    fake.setTiming({ protectedMs: 150 });
    const started = performance.now();
    const pending = tune("/auto/v104.1");

    const [attempt] = (await statusWhen((tuners) => tuners.some(inUse))).filter(
      inUse,
    );
    expect(attempt).toMatchObject({ VctNumber: "104.1", NetworkRate: 0 });

    const response = await pending;
    const real = recorded(
      "GET /auto/v104.1",
      "811 Content Protection Required",
    );
    expect(response.status).toBe(real.status);
    expectHeaders(response, real);
    expect(performance.now() - started).toBeGreaterThanOrEqual(145);
    await statusWhen((tuners) => !tuners.some(inUse));
  });

  test("the unprotected ATSC 3.0 channel has no sample and says so", async () => {
    const response = await tune("/auto/v133.1");

    expect(response.status).toBe(501);
    expect((await status()).some(inUse)).toBe(false);
  });
});

describe("controls", () => {
  test("a tuner used at home looks exactly like the HDHomeRun app's", async () => {
    expect(fake.useAtHome("5.1", { tuner: 2 })).toBe("tuner2");

    expect(await statusText()).toBe(fixture("status-app-viewer.json"));

    fake.releaseAtHome("tuner2");
    expect(await statusText()).toBe(fixture("status-idle.json"));
  });

  test("a tuner used at home cannot be given to a stream", async () => {
    fake.useAtHome("5.1", { tuner: 2 });
    fake.useAtHome("4.1", { tuner: 3, targetIp: "127.0.0.1" });

    const named = await tune("/tuner2/v2.1");
    expect(named.headers.get("X-HDHomeRun-Error")).toBe("804 Tuner In Use");
    const auto = await tune("/auto/v2.1");
    expect(auto.headers.get("X-HDHomeRun-Resource")).toBe("tuner0");
    expect((await status())[3]).toMatchObject({ TargetIP: "127.0.0.1" });
  });

  test("four tuners used at home leave none: every stream is refused with 805", async () => {
    const taken = ["2.1", "4.1", "5.1", "11.1"].map((channel) =>
      fake.useAtHome(channel),
    );
    expect(taken.toSorted()).toEqual(["tuner0", "tuner1", "tuner2", "tuner3"]);
    expect(() => fake.useAtHome("13.1")).toThrow(/No free tuner/);

    const refused = await tune("/auto/v13.1");
    expect(refused.status).toBe(503);
    expect(refused.headers.get("X-HDHomeRun-Error")).toBe(
      "805 All Tuners In Use",
    );

    fake.releaseAtHome("tuner1");
    const played = await tune("/auto/v13.1");
    expect(played.headers.get("X-HDHomeRun-Resource")).toBe("tuner1");
  });

  test("home use is refused for an unknown channel, a taken tuner and a tuner that is not there", () => {
    fake.useAtHome("5.1", { tuner: 2 });

    expect(() => fake.useAtHome("999.9")).toThrow(/No channel 999.9/);
    expect(() => fake.useAtHome("2.1", { tuner: 2 })).toThrow(/No free tuner/);
    expect(() => fake.useAtHome("2.1", { tuner: 4 })).toThrow(/No free tuner/);
    expect(() => fake.releaseAtHome("tuner0")).toThrow(/not in use at home/);
  });

  test("no signal: 807 after the delay, with the tuner held and reading zero quality meanwhile", async () => {
    fake.setReception("8.1", "no-signal");
    fake.setTiming({ noSignalMs: 150 });
    const started = performance.now();
    const pending = tune("/auto/v8.1");

    await statusWhen((tuners) => tuners.some(inUse));
    expect(await statusText()).toBe(
      fixture("status-no-signal-attempt.json").replace(
        "192.0.2.10",
        "127.0.0.1",
      ),
    );

    const response = await pending;
    const real = recorded("GET /auto/v8.1", "807 No Video Data");
    expect(response.status).toBe(real.status);
    expectHeaders(response, real);
    expect(response.headers.get("X-HDHomeRun-Resource")).toBeNull();
    expect(performance.now() - started).toBeGreaterThanOrEqual(145);
    await statusWhen((tuners) => !tuners.some(inUse));
  });

  test("a failed tune can be an error reply", async () => {
    fake.setReception("2.1", "tune-failed");

    const response = await tune("/auto/v2.1");

    expect(response.status).toBe(503);
    expect(response.headers.get("X-HDHomeRun-Error")).toBe("806 Tune Failed");
    expectHeaders(response, recorded("GET /auto/v8.1", "807 No Video Data"), [
      "X-HDHomeRun-Error",
    ]);
    await statusWhen((tuners) => !tuners.some(inUse));
  });

  test("a failed tune can be a dropped connection", async () => {
    fake.setReception("2.1", "dropped");

    await expect(tune("/auto/v2.1")).rejects.toThrow();
    await statusWhen((tuners) => !tuners.some(inUse));
  });

  test("a failed tune can be silence, holding the tuner until the client gives up", async () => {
    fake.setReception("2.1", "silent");
    const pending = tune("/auto/v2.1");
    const outcome = Promise.race([
      pending.then(
        () => "answered",
        () => "left",
      ),
      sleep(200).then(() => "silent"),
    ]);

    expect(await outcome).toBe("silent");
    expect((await status()).filter(inUse)).toHaveLength(1);

    leave.abort();
    await statusWhen((tuners) => !tuners.some(inUse));
  });

  test("reception is per channel and can be put back", async () => {
    fake.setReception("2.1", "tune-failed");

    expect((await tune("/auto/v4.1")).status).toBe(200);
    fake.setReception("2.1", "ok");
    expect((await tune("/auto/v2.1")).status).toBe(200);
  });

  test("a slow tune holds its tuner, unlocked, until the reply", async () => {
    fake.setTiming({ tuneMs: 150 });
    const started = performance.now();
    const pending = tune("/auto/v33.1");

    const [tuning] = (await statusWhen((tuners) => tuners.some(inUse))).filter(
      inUse,
    );
    const justTuned = (
      JSON.parse(fixture("status-just-tuned.json")) as TunerStatus[]
    )[3]!;
    expect(tuning).toEqual({
      ...justTuned,
      Resource: "tuner2",
      SignalStrengthPercent: 54,
      TargetIP: "127.0.0.1",
    });

    const response = await pending;
    expect(response.status).toBe(200);
    expect(performance.now() - started).toBeGreaterThanOrEqual(145);
    expect((await status())[2]).toMatchObject({ SymbolQualityPercent: 100 });
  });

  test("a client that leaves during a tune frees the tuner", async () => {
    fake.setTiming({ tuneMs: 5_000 });
    const pending = tune("/auto/v2.1").catch(() => undefined);
    await statusWhen((tuners) => tuners.some(inUse));

    leave.abort();
    await pending;

    await statusWhen((tuners) => !tuners.some(inUse));
  });

  test("a removed channel leaves both lineups and cannot be tuned", async () => {
    fake.removeChannel("2.1");

    for (const path of ["/lineup.json", "/lineup.json?show=all&tuning"]) {
      const response = await fetch(`${fake.url}${path}`);
      const lineup = (await response.json()) as { GuideNumber: string }[];
      expect(lineup).toHaveLength(97);
      expect(lineup.map((channel) => channel.GuideNumber)).not.toContain("2.1");
    }
    const response = await tune("/auto/v2.1");
    expect(response.headers.get("X-HDHomeRun-Error")).toBe(
      "801 Unknown Channel",
    );
  });

  test("an unresponsive device accepts connections and answers nothing", async () => {
    fake.setUnresponsive(true);

    for (const url of [
      `${fake.url}/discover.json`,
      `${fake.streamUrl}/auto/v2.1`,
    ]) {
      await expect(
        fetch(url, { signal: AbortSignal.timeout(150) }),
      ).rejects.toThrow(/timeout/i);
    }

    // The guide is not the device, and another process must be able to undo it.
    const guide = await fetch(`${fake.guideUrl}?DeviceAuth=${fake.deviceAuth}`);
    expect(guide.status).toBe(200);
    await fetch(fake.controlUrl, {
      method: "POST",
      body: JSON.stringify({ call: "setUnresponsive", args: [false] }),
    });
    expect((await fetch(`${fake.url}/discover.json`)).status).toBe(200);
  });

  test("reset undoes every control and leaves a playing stream alone", async () => {
    await tune("/auto/v2.1");
    fake.useAtHome("5.1");
    fake.setReception("4.1", "no-signal");
    fake.setTiming({ tuneMs: 5_000 });
    fake.removeChannel("11.1");
    fake.setUnresponsive(true);
    fake.rotateDeviceAuth();
    fake.setGuideFailing(true);
    fake.setGuideTime("2027-01-01T00:00:00Z");
    await fetch(`${fake.url}/channels/US19616.png`);

    fake.reset();

    expect((await status()).filter(inUse)).toMatchObject([
      { Resource: "tuner2", VctNumber: "2.1" },
    ]);
    // Tuners are handed out from the start again, past the one in use.
    const next = await tune("/auto/v4.1");
    expect(next.status).toBe(200);
    expect(next.headers.get("X-HDHomeRun-Resource")).toBe("tuner3");
    expect((await tune("/auto/v11.1")).status).toBe(200);
    const guide = await fetch(`${fake.guideUrl}?DeviceAuth=${fake.deviceAuth}`);
    expect(await guide.text()).toBe(servedGuide());
    expect(fake.deviceAuth).toBe("RedactedDeviceAuth000000");
    expect(fake.guideRequests()).toHaveLength(1);
    expect(fake.logoRequests()).toEqual([]);
  });

  test("another process can use the controls over HTTP", async () => {
    const control = async (call: string, ...args: unknown[]) => {
      const response = await fetch(fake.controlUrl, {
        method: "POST",
        body: JSON.stringify({ call, args }),
      });
      return {
        status: response.status,
        ...((await response.json()) as { result?: unknown; error?: string }),
      };
    };

    expect(await control("useAtHome", "5.1", { tuner: 2 })).toEqual({
      status: 200,
      result: "tuner2",
    });
    expect(await statusText()).toBe(fixture("status-app-viewer.json"));
    expect(await control("tuners")).toEqual({
      status: 200,
      result: JSON.parse(fixture("status-app-viewer.json")) as unknown,
    });
    expect(await control("setReception", "8.1", "no-signal")).toEqual({
      status: 200,
    });
    expect((await tune("/auto/v8.1")).headers.get("X-HDHomeRun-Error")).toBe(
      "807 No Video Data",
    );

    expect(await control("useAtHome", "999.9")).toEqual({
      status: 400,
      error: "No channel 999.9 in the lineup",
    });
    for (const [call, ...args] of [
      ["stop"],
      ["setReception", "2.1", "snowy"],
      ["setUnresponsive", "false"],
      ["setTiming", { tuneMs: -1 }],
      ["useAtHome"],
    ] as const) {
      expect(await control(call, ...args), call).toMatchObject({
        status: 400,
        error: expect.any(String) as unknown,
      });
    }
    const garbled = await fetch(fake.controlUrl, { method: "POST", body: "{" });
    expect(garbled.status).toBe(400);
    expect((await fetch(`${fake.url}/discover.json`)).status).toBe(200);
  });
});

describe("the guide", () => {
  const download = (deviceAuth: string) =>
    fetch(`${fake.guideUrl}?DeviceAuth=${deviceAuth}`);
  /** Every programme's start and stop, sorted. */
  const programmes = (xml: string) =>
    [...xml.matchAll(/<programme start="(\S+) \+0000" stop="(\S+) \+0000"/g)]
      .map(([, start, stop]) => `${start} ${stop}`)
      .toSorted();

  test("is the real download, gzipped, for the device's DeviceAuth", async () => {
    const { headers, body } = await rawGet(
      `${fake.guideUrl}?DeviceAuth=${fake.deviceAuth}`,
    );

    for (const name of ["Content-Type", "Content-Encoding", "Cache-Control"]) {
      expect(headers[name.toLowerCase()], name).toBe(
        RECORDED.guide.headers[name],
      );
    }
    expect(gunzipSync(body).toString("utf8")).toBe(servedGuide());
    expect(fake.guideRequests()).toEqual([
      { deviceAuth: "RedactedDeviceAuth000000", status: 200 },
    ]);
  });

  test("uses one id for two channels, as the real guide does", async () => {
    const xml = await (await download(fake.deviceAuth)).text();

    const ids = [...xml.matchAll(/<channel id="([^"]+)">/g)].map(
      ([, id]) => id,
    );
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(4);
  });

  test("refuses a DeviceAuth that is missing or out of date", async () => {
    const old = fake.deviceAuth;
    const fresh = fake.rotateDeviceAuth();

    expect(fresh).toMatch(/^[A-Za-z0-9-]{24}$/);
    expect(fresh).not.toBe(old);
    const discover = await fetch(`${fake.url}/discover.json`);
    expect(await discover.json()).toMatchObject({ DeviceAuth: fresh });

    expect((await download(old)).status).toBe(403);
    expect((await fetch(fake.guideUrl)).status).toBe(403);
    expect((await download(fresh)).status).toBe(200);
    expect(fake.guideRequests()).toEqual([
      { deviceAuth: old, status: 403 },
      { deviceAuth: null, status: 403 },
      { deviceAuth: fresh, status: 200 },
    ]);
  });

  test("can be made to fail", async () => {
    fake.setGuideFailing(true);
    expect((await download(fake.deviceAuth)).status).toBe(500);

    fake.setGuideFailing(false);
    expect((await download(fake.deviceAuth)).status).toBe(200);
  });

  test("can be moved to another time, in whole half hours", async () => {
    const original = programmes(fixture("guide.xml"));

    // 18 days and 6 hours after the half hour the fixture was downloaded in.
    fake.setGuideTime("2026-12-26T11:52:00Z");
    const moved = await (await download(fake.deviceAuth)).text();

    expect(programmes(moved)).toHaveLength(24);
    expect(programmes(moved)[0]).toBe("20261226110000 20261226120000");
    expect(programmes(moved)).toEqual(
      original.map((times) =>
        times.replace(/\d{14}/g, (time) => String(Number(time) + 18_060_000)),
      ),
    );
    expect(moved.replace(/\d{14} \+0000/g, "")).toBe(
      servedGuide().replace(/\d{14} \+0000/g, ""),
    );
    expect(() => fake.setGuideTime("teatime")).toThrow(/Not a time/);
  });

  test("starts at the time it is given, and reset puts it back there", async () => {
    const started = await startFakeDevice({
      guideTime: "2026-12-26T11:52:00Z",
    });
    try {
      const first = async () => {
        const url = `${started.guideUrl}?DeviceAuth=${started.deviceAuth}`;
        return programmes(await (await fetch(url)).text())[0];
      };
      const startFirst = "20261226110000 20261226120000";
      expect(await first()).toBe(startFirst);

      started.setGuideTime("2027-01-01T11:52:00Z");
      expect(await first()).toBe("20270101110000 20270101120000");
      started.reset();

      expect(await first()).toBe(startFirst);
    } finally {
      await started.stop();
    }
  });

  test("refuses to start at a time it cannot read", async () => {
    await expect(startFakeDevice({ guideTime: "teatime" })).rejects.toThrow(
      /Not a time: teatime/,
    );
  });
});

describe("the logos", () => {
  const icons = async (): Promise<string[]> => {
    const xml = await (
      await fetch(`${fake.guideUrl}?DeviceAuth=${fake.deviceAuth}`)
    ).text();
    // Programmes carry `<icon>`s too, under `/titles/`. Only channels' are logos.
    return [
      ...xml.matchAll(
        /<channel [^>]*>[^]*?<icon src="([^"]+)"[^]*?<\/channel>/g,
      ),
    ].map(([, src]) => src ?? "");
  };

  test("the guide's icons point at the fake, never at Silicondust", async () => {
    const sources = await icons();
    expect(sources).toHaveLength(6);
    for (const src of sources) {
      expect(src.startsWith(`${fake.url}/channels/`), src).toBe(true);
    }
    expect(fixture("guide.xml")).toContain("https://img.hdhomerun.com/");
  });

  test("are synthetic PNGs: one light, one dark, one that shows nothing, and a light palette one", async () => {
    const judged: Record<string, unknown> = {};
    for (const src of new Set(await icons())) {
      const response = await fetch(src);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/png");
      judged[src.slice(src.lastIndexOf("/") + 1)] = judgeLogo(
        new Uint8Array(await response.arrayBuffer()),
      );
    }
    expect(judged).toEqual({
      "US19616.png": { dark: false },
      "US91694.png": { dark: true },
      "US20371.png": null,
      "US82682.png": { dark: false },
    });
  });

  test("answers 404 for any other name, and records every request", async () => {
    for (const path of ["/channels/US00000.png", "/channels/US19616"]) {
      expect((await fetch(`${fake.url}${path}`)).status).toBe(404);
    }
    await fetch(`${fake.url}/channels/US91694.png`);
    expect(fake.logoRequests()).toEqual([
      "/channels/US00000.png",
      "/channels/US19616",
      "/channels/US91694.png",
    ]);
  });
});

describe("starting and stopping", () => {
  test("two fakes run side by side on ports of their own", async () => {
    const other = await startFakeDevice();
    try {
      const ports = [fake.url, fake.streamUrl, other.url, other.streamUrl].map(
        (url) => new URL(url).port,
      );
      expect(new Set(ports).size).toBe(4);
      other.useAtHome("5.1");
      expect(await statusText()).toBe(fixture("status-idle.json"));
    } finally {
      await other.stop();
    }
  });

  test("stop ends streams that are playing and frees both ports", async () => {
    const response = await tune("/auto/v2.1");
    const reading = response.arrayBuffer();

    await fake.stop();

    // A stream with no length ends when its connection closes.
    expect((await reading).byteLength).toBeGreaterThan(0);
    await expect(fetch(`${fake.url}/discover.json`)).rejects.toThrow();
    await expect(fetch(`${fake.streamUrl}/auto/v2.1`)).rejects.toThrow();
    const again = await startFakeDevice({
      port: Number(new URL(fake.url).port),
      streamPort: Number(new URL(fake.streamUrl).port),
    });
    await again.stop();
    await fake.stop();
  });

  test("a port that is taken is an error, and leaves nothing listening", async () => {
    await expect(
      startFakeDevice({
        streamPort: Number(new URL(fake.url).port),
      }),
    ).rejects.toThrow(/EADDRINUSE/);
  });
});
