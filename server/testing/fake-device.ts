/**
 * A fake HDHomeRun for tests, with a fake of Silicondust's guide beside it.
 * It answers as the real device did for ticket 1 (`docs/findings/device.md`,
 * `fixtures/device/`) and plays the synthetic samples. See `README.md`.
 */
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { EndlessStream } from "./endless-stream";
import { ensureSamples, SAMPLE_TICKS, type Samples } from "./samples";

function fixture(name: string): string {
  return readFileSync(
    new URL(`./fixtures/device/${name}`, import.meta.url),
    "utf8",
  );
}

/** A lineup entry, as far as the fake reads it. */
interface Channel {
  GuideNumber: string;
  GuideName: string;
  VideoCodec: string;
  DRM?: number;
  /** Only in the lineup asked for with `?tuning`. */
  Frequency?: number;
  URL: string;
}

const DISCOVER = JSON.parse(fixture("discover.json")) as Record<
  string,
  unknown
> & { DeviceAuth: string };
const LINEUP = JSON.parse(fixture("lineup.json")) as Channel[];
const LINEUP_WITH_TUNING = JSON.parse(
  fixture("lineup-show-all-tuning.json"),
) as Channel[];
const LINEUP_STATUS = fixture("lineup_status.json");
const GUIDE = fixture("guide.xml");

/** The guide fixture was downloaded at 05:44 UTC on December 8, 2026. */
const GUIDE_DOWNLOADED = Date.UTC(2026, 11, 8, 5, 44);
const HALF_HOUR = 30 * 60 * 1000;

/** The iPhone that watched at home in `status-app-viewer.json`. */
const HOME_TARGET_IP = "192.0.2.20";

/** How often a stream sends what has fallen due. */
const SEND_EVERY_MS = 20;

/**
 * What a channel does when it is asked for.
 *
 * - `ok`: it plays.
 * - `no-signal`: `807 No Video Data`, after `noSignalMs`.
 * - `tune-failed`: `806 Tune Failed`, after `tuneMs`.
 * - `dropped`: the connection closes with no reply, after `tuneMs`.
 * - `silent`: no reply at all, and the tuner is held until the client leaves.
 */
export type Reception =
  "ok" | "no-signal" | "tune-failed" | "dropped" | "silent";

const RECEPTIONS: readonly string[] = [
  "ok",
  "no-signal",
  "tune-failed",
  "dropped",
  "silent",
] satisfies Reception[];

export interface FakeTiming {
  /** From a stream request to its reply. */
  tuneMs: number;
  /** How long a channel with no signal takes to say so. */
  noSignalMs: number;
  /** How long a protected channel takes to refuse. */
  protectedMs: number;
}

/** What ticket 1 measured on the real device. */
export const REAL_TIMING: Readonly<FakeTiming> = {
  tuneMs: 350,
  noSignalMs: 10_000,
  protectedMs: 3_900,
};

/** The fake's own timing: the same order of events, without the waiting. */
export const QUICK_TIMING: Readonly<FakeTiming> = {
  tuneMs: 20,
  noSignalMs: 200,
  protectedMs: 80,
};

/** One entry of `status.json`. An idle tuner has only `Resource`. */
export interface TunerStatus {
  Resource: string;
  VctNumber?: string;
  VctName?: string;
  Frequency?: number;
  SignalStrengthPercent?: number;
  SignalQualityPercent?: number;
  SymbolQualityPercent?: number;
  TargetIP?: string;
  NetworkRate?: number;
}

export interface GuideRequest {
  /** The `DeviceAuth` the request carried, if any. */
  deviceAuth: string | null;
  /** What the fake answered. */
  status: number;
}

/**
 * What a test can make the fake do. Every argument and result is plain JSON,
 * so the same calls work from another process: see `README.md`.
 */
export interface FakeDeviceControls {
  /**
   * Takes a tuner the way the HDHomeRun app at home does, and returns its
   * name, such as `tuner2`. Four of these leave no tuner free.
   */
  useAtHome(
    channel: string,
    options?: { tuner?: number; targetIp?: string },
  ): string;
  /** Frees a tuner taken with `useAtHome`. */
  releaseAtHome(tuner: string): void;
  /** Sets what happens the next time `channel` is asked for. */
  setReception(channel: string, reception: Reception): void;
  /** Changes how long replies take, for requests made from now on. */
  setTiming(timing: Partial<FakeTiming>): void;
  /** Takes a channel out of the lineup. */
  removeChannel(channel: string): void;
  /** While set, the device accepts connections and answers none of them. */
  setUnresponsive(unresponsive: boolean): void;
  /** Changes `DeviceAuth`, as the real device does now and then. */
  rotateDeviceAuth(): string;
  /** While set, the guide answers every download with a 500. */
  setGuideFailing(failing: boolean): void;
  /**
   * Moves the guide's four hours so they read as if downloaded at `time` (an
   * ISO 8601 string). `null` puts back the fixture's own times.
   */
  setGuideTime(time: string | null): void;
  /** Every guide download so far, oldest first. */
  guideRequests(): GuideRequest[];
  /** What `status.json` says now. */
  tuners(): TunerStatus[];
  /** Undoes every control above. Streams that are playing keep playing. */
  reset(): void;
}

const CONTROLS = [
  "useAtHome",
  "releaseAtHome",
  "setReception",
  "setTiming",
  "removeChannel",
  "setUnresponsive",
  "rotateDeviceAuth",
  "setGuideFailing",
  "setGuideTime",
  "guideRequests",
  "tuners",
  "reset",
] as const satisfies (keyof FakeDeviceControls)[];

export interface FakeDeviceOptions {
  /** Defaults to `QUICK_TIMING`. */
  timing?: Partial<FakeTiming>;
  /** The port for the JSON endpoints. Defaults to a free one. */
  port?: number;
  /** The port for streams. Defaults to a free one. */
  streamPort?: number;
  /** Defaults to `ensureSamples()`. */
  samples?: Samples;
}

interface TunerUse {
  channel: Channel;
  targetIp: string;
  /** False while the tuner is still looking for the channel. */
  locked: boolean;
  home: boolean;
}

const DEVICE_HEADERS = {
  Server: "HDHomeRun/1.0",
  Connection: "close",
  "Cache-Control": "no-cache",
};

const JSON_HEADERS = {
  ...DEVICE_HEADERS,
  "Content-Type": 'application/json; charset="utf-8"',
  "Access-Control-Allow-Origin": "*",
};

/** A reply with no body, which is every reply to a stream that will not play. */
function refuse(res: ServerResponse, status: number, error?: string): void {
  res.writeHead(status, {
    ...DEVICE_HEADERS,
    "Content-Length": "0",
    ...(error === undefined ? {} : { "X-HDHomeRun-Error": error }),
  });
  res.end();
}

/** The device sends its longer replies with no length and closes after them. */
function untilClose(res: ServerResponse): void {
  res.useChunkedEncodingByDefault = false;
}

/** The address a client connected from, as `status.json` writes it. */
function targetIpOf(req: IncomingMessage): string {
  const address = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  return address.includes(":") ? `[${address}]` : address;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function xmltvTime(ms: number): string {
  return new Date(ms).toISOString().replace(/\D/g, "").slice(0, 14);
}

function xmltvMs(time: string): number {
  const [, y, mo, d, h, mi, s] = /(....)(..)(..)(..)(..)(..)/.exec(time) ?? [];
  return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
}

export class FakeDevice implements FakeDeviceControls {
  /** `discover.json`, the lineup, `status.json` and `lineup_status.json`. */
  readonly url: string;
  /** Streams, at `/auto/v<GuideNumber>`: the real device's port 5004. */
  readonly streamUrl: string;
  /** Stands in for `https://api.hdhomerun.com/api/xmltv`. */
  readonly guideUrl: string;
  /** Takes the controls from another process: see `README.md`. */
  readonly controlUrl: string;

  readonly #servers: Server[];
  readonly #mpeg2: EndlessStream;
  readonly #h264: EndlessStream;
  readonly #startTiming: FakeTiming;

  readonly #tuners: (TunerUse | undefined)[] = Array.from({
    length: Number(DISCOVER.TunerCount),
  });
  /** The device does not hand tuners out lowest first. */
  #nextTuner = 2;
  #timing: FakeTiming;
  #receptions = new Map<string, Reception>();
  #removed = new Set<string>();
  #unresponsive = false;
  #deviceAuth = DISCOVER.DeviceAuth;
  #rotations = 0;
  #guideFailing = false;
  #guideShiftMs = 0;
  #guideRequests: GuideRequest[] = [];

  /** Use `startFakeDevice`. */
  constructor(
    servers: { device: Server; streams: Server },
    samples: { mpeg2: Buffer; h264: Buffer },
    timing: FakeTiming,
  ) {
    this.#servers = [servers.device, servers.streams];
    this.#mpeg2 = new EndlessStream(samples.mpeg2, SAMPLE_TICKS);
    this.#h264 = new EndlessStream(samples.h264, SAMPLE_TICKS);
    this.#startTiming = timing;
    this.#timing = timing;

    const port = (server: Server) => (server.address() as AddressInfo).port;
    this.url = `http://127.0.0.1:${port(servers.device)}`;
    this.streamUrl = `http://127.0.0.1:${port(servers.streams)}`;
    this.guideUrl = `${this.url}/api/xmltv`;
    this.controlUrl = `${this.url}/fake/control`;

    servers.device.on("request", (req, res) => {
      if (!this.#unresponsive) void this.#answer(req, res);
    });
    servers.streams.on("request", (req, res) => {
      if (!this.#unresponsive) this.#tune(req, res);
    });
  }

  /** The `DeviceAuth` that `discover.json` gives and the guide accepts. */
  get deviceAuth(): string {
    return this.#deviceAuth;
  }

  /** Closes every connection and frees both ports. */
  async stop(): Promise<void> {
    await Promise.all(
      this.#servers
        .filter((server) => server.listening)
        .map((server) => {
          const closed = once(server, "close");
          server.close();
          server.closeAllConnections();
          return closed;
        }),
    );
  }

  useAtHome(
    number: string,
    options: { tuner?: number; targetIp?: string } = {},
  ): string {
    const channel = this.#channel(number);
    if (!channel) throw new Error(`No channel ${number} in the lineup`);
    const tuner = options.tuner ?? this.#freeTuner();
    if (
      tuner === undefined ||
      !(tuner in this.#tuners) ||
      this.#tuners[tuner]
    ) {
      throw new Error(`No free tuner for ${number} at home`);
    }
    this.#claim(tuner, {
      channel,
      targetIp: options.targetIp ?? HOME_TARGET_IP,
      locked: true,
      home: true,
    });
    return `tuner${tuner}`;
  }

  releaseAtHome(name: string): void {
    const tuner = this.#tuners.findIndex(
      (use, index) => use?.home && `tuner${index}` === name,
    );
    if (tuner === -1) throw new Error(`${name} is not in use at home`);
    this.#tuners[tuner] = undefined;
  }

  setReception(number: string, reception: Reception): void {
    if (!RECEPTIONS.includes(reception)) {
      throw new Error(`Not a reception: ${String(reception)}`);
    }
    this.#receptions.set(number, reception);
  }

  setTiming(timing: Partial<FakeTiming>): void {
    this.#timing = { ...this.#timing, ...timing };
  }

  removeChannel(number: string): void {
    this.#removed.add(number);
  }

  setUnresponsive(unresponsive: boolean): void {
    this.#unresponsive = unresponsive;
  }

  rotateDeviceAuth(): string {
    this.#rotations++;
    // 24 characters, like the real one.
    this.#deviceAuth = `FakeDeviceAuth${String(this.#rotations).padStart(10, "0")}`;
    return this.#deviceAuth;
  }

  setGuideFailing(failing: boolean): void {
    this.#guideFailing = failing;
  }

  setGuideTime(time: string | null): void {
    const ms = time === null ? GUIDE_DOWNLOADED : Date.parse(time);
    if (Number.isNaN(ms)) throw new Error(`Not a time: ${time}`);
    // Whole half hours, so programmes still start on the hour and half hour.
    this.#guideShiftMs =
      (Math.floor(ms / HALF_HOUR) - Math.floor(GUIDE_DOWNLOADED / HALF_HOUR)) *
      HALF_HOUR;
  }

  guideRequests(): GuideRequest[] {
    return [...this.#guideRequests];
  }

  tuners(): TunerStatus[] {
    return this.#tuners.map((use, index) => {
      const Resource = `tuner${index}`;
      if (!use) return { Resource };
      // Until a tuner locks, only the strength reads above zero.
      return {
        Resource,
        VctNumber: use.channel.GuideNumber,
        VctName: use.channel.GuideName,
        Frequency: use.channel.Frequency,
        SignalStrengthPercent: 54,
        SignalQualityPercent: use.locked ? 77 : 0,
        SymbolQualityPercent: use.locked ? 100 : 0,
        TargetIP: use.targetIp,
        NetworkRate: use.locked ? 1214720 : 0,
      };
    });
  }

  reset(): void {
    this.#tuners.forEach((use, index) => {
      if (use?.home) this.#tuners[index] = undefined;
    });
    this.#timing = this.#startTiming;
    this.#receptions = new Map();
    this.#removed = new Set();
    this.#unresponsive = false;
    this.#deviceAuth = DISCOVER.DeviceAuth;
    this.#rotations = 0;
    this.#guideFailing = false;
    this.#guideShiftMs = 0;
    this.#guideRequests = [];
  }

  #channel(number: string): Channel | undefined {
    if (this.#removed.has(number)) return undefined;
    return LINEUP_WITH_TUNING.find((c) => c.GuideNumber === number);
  }

  #freeTuner(): number | undefined {
    const count = this.#tuners.length;
    for (let step = 0; step < count; step++) {
      const tuner = (this.#nextTuner + step) % count;
      if (!this.#tuners[tuner]) return tuner;
    }
    return undefined;
  }

  #claim(tuner: number, use: TunerUse): void {
    this.#tuners[tuner] = use;
    this.#nextTuner = tuner + 1;
  }

  /** The JSON endpoints, the guide and the controls. */
  async #answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // The real device writes its addresses from the name it was asked by.
    const asked = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "127.0.0.1"}`,
    );
    const origins = {
      device: `http://${asked.host}`,
      streams: `http://${asked.hostname}:${new URL(this.streamUrl).port}`,
    };

    switch (asked.pathname) {
      case "/discover.json": {
        const body = JSON.stringify({
          ...DISCOVER,
          DeviceAuth: this.#deviceAuth,
          BaseURL: origins.device,
          LineupURL: `${origins.device}/lineup.json`,
        });
        res.writeHead(200, {
          ...JSON_HEADERS,
          "Content-Length": Buffer.byteLength(body),
        });
        res.end(body);
        return;
      }
      case "/lineup.json": {
        // Asked with `show=all` or without, the real lineups hold the same 98.
        const lineup = asked.searchParams.has("tuning")
          ? LINEUP_WITH_TUNING
          : LINEUP;
        const channels = lineup
          .filter((channel) => !this.#removed.has(channel.GuideNumber))
          .map((channel) => ({
            ...channel,
            URL: `${origins.streams}/auto/v${channel.GuideNumber}`,
          }));
        untilClose(res);
        res.writeHead(200, JSON_HEADERS);
        res.end(JSON.stringify(channels));
        return;
      }
      case "/status.json": {
        const body = JSON.stringify(this.tuners());
        res.writeHead(200, {
          ...JSON_HEADERS,
          "Content-Length": Buffer.byteLength(body),
        });
        res.end(body);
        return;
      }
      case "/lineup_status.json":
        untilClose(res);
        res.writeHead(200, JSON_HEADERS);
        res.end(LINEUP_STATUS);
        return;
      case "/api/xmltv":
        this.#guide(asked.searchParams.get("DeviceAuth"), res);
        return;
      case "/fake/control":
        await this.#control(req, res);
        return;
      default:
        refuse(res, 404);
    }
  }

  #guide(deviceAuth: string | null, res: ServerResponse): void {
    // Silicondust's reply to a wrong DeviceAuth was not captured: the 403 is
    // the fake's own.
    const status = this.#guideFailing
      ? 500
      : deviceAuth === this.#deviceAuth
        ? 200
        : 403;
    this.#guideRequests.push({ deviceAuth, status });
    if (status !== 200) {
      res.writeHead(status, { "Content-Length": "0" });
      res.end();
      return;
    }
    const xml = GUIDE.replace(
      /\b(start|stop)="(\d{14}) \+0000"/g,
      (_, name: string, time: string) =>
        `${name}="${xmltvTime(xmltvMs(time) + this.#guideShiftMs)} +0000"`,
    );
    res.writeHead(200, {
      Server: "nginx",
      "Content-Type": 'application/xml; charset="utf-8"',
      "Content-Encoding": "gzip",
      Vary: "negotiate,Accept-Encoding",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "max-age=86400, max-age=1800",
    });
    res.end(gzipSync(xml));
  }

  async #control(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let status = 200;
    let body: { result?: unknown; error?: string };
    try {
      const { call, args = [] } = (await readJson(req)) as {
        call?: unknown;
        args?: unknown[];
      };
      const name = CONTROLS.find((control) => control === call);
      if (!name) throw new Error(`Not a control: ${String(call)}`);
      const controls = this as unknown as Record<
        typeof name,
        (...args: unknown[]) => unknown
      >;
      body = { result: controls[name](...args) };
    } catch (error) {
      status = 400;
      body = { error: error instanceof Error ? error.message : String(error) };
    }
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }

  /** A stream request: `/auto/v<GuideNumber>` or `/tuner<n>/v<GuideNumber>`. */
  #tune(req: IncomingMessage, res: ServerResponse): void {
    const { pathname } = new URL(req.url ?? "/", this.streamUrl);
    const [, named, number] =
      /^\/(?:auto|tuner(\d+))\/v(.+)$/.exec(pathname) ?? [];
    const asked = named === undefined ? undefined : Number(named);
    if (number === undefined || (asked ?? 0) >= this.#tuners.length) {
      refuse(res, 404);
      return;
    }
    const channel = this.#channel(number);
    if (!channel) {
      refuse(res, 404, "801 Unknown Channel");
      return;
    }
    const tuner = asked ?? this.#freeTuner();
    if (tuner === undefined) {
      refuse(res, 503, "805 All Tuners In Use");
      return;
    }
    if (this.#tuners[tuner]) {
      refuse(res, 503, "804 Tuner In Use");
      return;
    }

    const outcome = channel.DRM
      ? "protected"
      : (this.#receptions.get(number) ?? "ok");
    const samples: Record<string, EndlessStream | undefined> = {
      MPEG2: this.#mpeg2,
      H264: this.#h264,
    };
    const sample = samples[channel.VideoCodec];
    if (outcome === "ok" && !sample) {
      // The real device plays its one unprotected ATSC 3.0 channel as HEVC.
      // The server never asks for it, and there is no HEVC sample.
      res.writeHead(501, { "X-Fake-HDHomeRun": "No HEVC sample" });
      res.end();
      return;
    }

    // The tuner is taken from the request on, before the device has replied.
    const use: TunerUse = {
      channel,
      targetIp: targetIpOf(req),
      locked: false,
      home: false,
    };
    this.#claim(tuner, use);
    const { tuneMs, noSignalMs, protectedMs } = this.#timing;
    const delay =
      outcome === "no-signal"
        ? noSignalMs
        : outcome === "protected"
          ? protectedMs
          : tuneMs;
    const reply = setTimeout(() => {
      switch (outcome) {
        case "ok":
          use.locked = true;
          untilClose(res);
          res.writeHead(200, {
            ...DEVICE_HEADERS,
            "Content-Type": "video/mpeg",
            "Access-Control-Allow-Origin": "*",
            "transferMode.dlna.org": "Streaming",
            "X-HDHomeRun-Resource": `tuner${tuner}`,
          });
          if (sample) play(sample, res);
          return;
        case "no-signal":
          refuse(res, 503, "807 No Video Data");
          return;
        case "tune-failed":
          refuse(res, 503, "806 Tune Failed");
          return;
        case "protected":
          refuse(res, 503, "811 Content Protection Required");
          return;
        case "dropped":
          res.destroy();
          return;
        case "silent":
      }
    }, delay);
    res.on("close", () => {
      clearTimeout(reply);
      if (this.#tuners[tuner] === use) this.#tuners[tuner] = undefined;
    });
  }
}

/** Sends the stream at the speed it plays, until the client leaves. */
function play(sample: EndlessStream, res: ServerResponse): void {
  const started = performance.now();
  let sent = 0;
  const send = () => {
    // A client that falls behind gets what it missed once it catches up.
    if (res.writableNeedDrain) return;
    const due = sample.bytesBy(performance.now() - started);
    if (due > sent) res.write(sample.read(sent, due));
    sent = due;
  };
  send();
  const sending = setInterval(send, SEND_EVERY_MS);
  res.on("close", () => clearInterval(sending));
}

async function listen(port: number): Promise<Server> {
  const server = createServer();
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}

/**
 * Starts a fake device on free ports. The first start on a machine makes the
 * sample streams with ffmpeg, which takes a few seconds.
 */
export async function startFakeDevice(
  options: FakeDeviceOptions = {},
): Promise<FakeDevice> {
  const samples = options.samples ?? (await ensureSamples());
  const [mpeg2, h264] = await Promise.all([
    readFile(samples.mpeg2.path),
    readFile(samples.h264.path),
  ]);
  const device = await listen(options.port ?? 0);
  const streams = await listen(options.streamPort ?? 0).catch(
    (error: unknown) => {
      device.close();
      throw error;
    },
  );
  return new FakeDevice(
    { device, streams },
    { mpeg2, h264 },
    { ...QUICK_TIMING, ...options.timing },
  );
}
