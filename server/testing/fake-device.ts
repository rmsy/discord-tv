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
import { json } from "node:stream/consumers";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { EndlessStream } from "./endless-stream";
import { fixture } from "./fixtures";
import { ensureSamples, SAMPLE_TICKS } from "./samples";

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

/** Where the guide's `<icon>`s point, which the fake answers in their place. */
const SILICONDUST_LOGOS = "https://img.hdhomerun.com/channels/";

/**
 * The synthetic logos in `fixtures/device/logos/`, by the name in the
 * guide's `<icon>`: one light, one dark, one with nothing that shows, and one
 * light palette image. No real logo is kept.
 */
const LOGOS = new Map(
  ["US19616", "US91694", "US20371", "US82682"].map((name) => [
    name,
    readFileSync(
      new URL(`./fixtures/device/logos/${name}.png`, import.meta.url),
    ),
  ]),
);

/** The guide fixture was downloaded at 05:44 UTC on December 8, 2026. */
const GUIDE_DOWNLOADED = Date.UTC(2026, 11, 8, 5, 44);
const HALF_HOUR = 30 * 60 * 1000;

/** The device does not hand tuners out lowest first. A fresh one gave this. */
const FIRST_TUNER = 2;

/** The iPhone that watched at home in `status-app-viewer.json`. */
const HOME_TARGET_IP = "192.0.2.20";

/** How often a stream sends what has fallen due. */
const SEND_EVERY_MS = 20;
/** A client that stops reading loses whatever is older than this. */
const KEPT_MS = 1_000;

const RECEPTION = z.enum([
  "ok",
  "no-signal",
  "tune-failed",
  "dropped",
  "silent",
]);

/**
 * What a channel does when it is asked for.
 *
 * - `ok`: it plays.
 * - `no-signal`: `807 No Video Data`, after `noSignalMs`.
 * - `tune-failed`: `806 Tune Failed`, after `tuneMs`.
 * - `dropped`: the connection closes with no reply, after `tuneMs`.
 * - `silent`: no reply at all, and the tuner is held until the client leaves.
 */
export type Reception = z.infer<typeof RECEPTION>;

const TIMING = z.object({
  tuneMs: z.number().nonnegative(),
  noSignalMs: z.number().nonnegative(),
  protectedMs: z.number().nonnegative(),
});

/**
 * How long the fake's replies take. It keeps the real device's order of
 * events without the waiting; the real times are in `docs/findings/device.md`.
 */
export interface FakeTiming {
  /** From a stream request to its reply. 20 here, 350 on the real device. */
  tuneMs: number;
  /** A channel with no signal saying so. 200 here, 10 000 on the device. */
  noSignalMs: number;
  /** A protected channel refusing. 80 here, 3 900 on the device. */
  protectedMs: number;
}

const QUICK_TIMING: FakeTiming = {
  tuneMs: 20,
  noSignalMs: 200,
  protectedMs: 80,
};

/** The ways a stream request ends without playing: the wait, then the error. */
const REFUSALS: Partial<
  Record<Reception | "protected", { after: keyof FakeTiming; error: string }>
> = {
  "no-signal": { after: "noSignalMs", error: "807 No Video Data" },
  "tune-failed": { after: "tuneMs", error: "806 Tune Failed" },
  protected: { after: "protectedMs", error: "811 Content Protection Required" },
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
  /**
   * While set, the device accepts connections and answers no new request. The
   * guide and the controls still answer, and so does anything already asked.
   */
  setUnresponsive(unresponsive: boolean): void;
  /** Changes `DeviceAuth`, as the real device does now and then. */
  rotateDeviceAuth(): string;
  /** While set, the guide answers every download with a 500. */
  setGuideFailing(failing: boolean): void;
  /**
   * Moves the guide's four hours so they read as if downloaded at `time`, an
   * ISO 8601 string.
   */
  setGuideTime(time: string): void;
  /** Every guide download so far, oldest first. */
  guideRequests(): GuideRequest[];
  /**
   * From now on serves `picture`, one of the synthetic logos by name, as the
   * logo `name`, as when Silicondust changes one. Null answers a 404.
   */
  setLogo(name: string, picture: string | null): void;
  /** The path of every logo asked for so far, oldest first. */
  logoRequests(): string[];
  /** What `status.json` says now. */
  tuners(): TunerStatus[];
  /**
   * Undoes every control above, the guide back to the time it started with.
   * Streams that are playing keep playing.
   */
  reset(): void;
}

/** What each control takes, checked when a call arrives from another process. */
const CONTROL_ARGS = {
  useAtHome: z.tuple([
    z.string(),
    z
      .object({
        tuner: z.number().int().optional(),
        targetIp: z.string().optional(),
      })
      .optional(),
  ]),
  releaseAtHome: z.tuple([z.string()]),
  setReception: z.tuple([z.string(), RECEPTION]),
  setTiming: z.tuple([TIMING.partial()]),
  removeChannel: z.tuple([z.string()]),
  setUnresponsive: z.tuple([z.boolean()]),
  rotateDeviceAuth: z.tuple([]),
  setGuideFailing: z.tuple([z.boolean()]),
  setGuideTime: z.tuple([z.string()]),
  guideRequests: z.tuple([]),
  setLogo: z.tuple([z.string(), z.enum([...LOGOS.keys()]).nullable()]),
  logoRequests: z.tuple([]),
  tuners: z.tuple([]),
  reset: z.tuple([]),
} satisfies Record<keyof FakeDeviceControls, z.ZodType<unknown[]>>;

const CONTROL_CALL = z.object({
  call: z.enum(Object.keys(CONTROL_ARGS) as (keyof typeof CONTROL_ARGS)[]),
  args: z.array(z.unknown()).default([]),
});

export interface FakeDeviceOptions {
  /** The port for the JSON endpoints. Defaults to a free one. */
  port?: number;
  /** The port for streams. Defaults to a free one. */
  streamPort?: number;
  /**
   * Where the guide starts, as `setGuideTime` takes it, and where `reset`
   * puts it back. Defaults to the time the fixture was downloaded.
   */
  guideTime?: string;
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

/** The device sends its longer replies with no length and closes after them. */
function untilClose(res: ServerResponse): void {
  res.useChunkedEncodingByDefault = false;
}

/** `discover.json` and `status.json` carry a length. The others do not. */
function sendJson(
  res: ServerResponse,
  body: string,
  withLength: boolean,
): void {
  if (withLength) res.setHeader("Content-Length", Buffer.byteLength(body));
  else untilClose(res);
  res.writeHead(200, JSON_HEADERS);
  res.end(body);
}

/** A reply with no body, which is every reply to a stream that will not play. */
function refuse(res: ServerResponse, status: number, error?: string): void {
  res.writeHead(status, {
    ...DEVICE_HEADERS,
    "Content-Length": "0",
    ...(error === undefined ? {} : { "X-HDHomeRun-Error": error }),
  });
  res.end();
}

/** Sends the stream at the speed it plays, until the client leaves. */
function play(stream: EndlessStream, res: ServerResponse): void {
  const started = performance.now();
  let sent = 0;
  const send = () => {
    if (res.writableNeedDrain) return;
    const elapsed = performance.now() - started;
    // A tuner does not wait for a client that fell behind.
    sent = Math.max(sent, stream.bytesBy(elapsed - KEPT_MS));
    const due = stream.bytesBy(elapsed);
    if (due > sent) res.write(stream.read(sent, due));
    sent = due;
  };
  send();
  const sending = setInterval(send, SEND_EVERY_MS);
  res.on("close", () => clearInterval(sending));
}

/** The address a client connected from, as `status.json` writes it. */
function targetIpOf(req: IncomingMessage): string {
  const address = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  return address.includes(":") ? `[${address}]` : address;
}

function xmltvTime(ms: number): string {
  return new Date(ms).toISOString().replace(/\D/g, "").slice(0, 14);
}

function xmltvMs(time: string): number {
  const [, y, mo, d, h, mi, s] = /(....)(..)(..)(..)(..)(..)/.exec(time) ?? [];
  return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
}

/** The sample each `VideoCodec` in the lineup plays. Shared by every fake. */
type Streams = Partial<Record<string, EndlessStream>>;
let streams: Promise<Streams> | undefined;

function loadStreams(): Promise<Streams> {
  streams ??= (async () => {
    const samples = await ensureSamples();
    const [mpeg2, h264] = await Promise.all([
      readFile(samples.mpeg2),
      readFile(samples.h264),
    ]);
    return {
      MPEG2: new EndlessStream(mpeg2, SAMPLE_TICKS),
      H264: new EndlessStream(h264, SAMPLE_TICKS),
    };
  })();
  return streams;
}

/**
 * How far to move the guide so it reads as if downloaded at `time`: whole
 * half hours, so programmes still start on the hour and half hour.
 */
function guideShift(time: string): number {
  const ms = Date.parse(time);
  if (Number.isNaN(ms)) throw new Error(`Not a time: ${time}`);
  return (
    (Math.floor(ms / HALF_HOUR) - Math.floor(GUIDE_DOWNLOADED / HALF_HOUR)) *
    HALF_HOUR
  );
}

export class FakeDevice implements FakeDeviceControls {
  readonly #device = createServer();
  readonly #streamServer = createServer();
  readonly #streams: Streams;
  #url = "";
  #streamPort = 0;

  readonly #tuners: (TunerUse | undefined)[] = Array.from({
    length: Number(DISCOVER.TunerCount),
  });
  #nextTuner = FIRST_TUNER;
  #timing = QUICK_TIMING;
  #receptions = new Map<string, Reception>();
  #removed = new Set<string>();
  #unresponsive = false;
  #deviceAuth = DISCOVER.DeviceAuth;
  #rotations = 0;
  #guideFailing = false;
  /** Where `reset` puts the guide back: the guide time it started with. */
  readonly #startGuideShiftMs: number;
  #guideShiftMs: number;
  #guideRequests: GuideRequest[] = [];
  #logoRequests: string[] = [];
  /** Logos served as another, or not at all, by `setLogo`. */
  #logosAs = new Map<string, string | null>();

  private constructor(streams: Streams, guideShiftMs: number) {
    this.#streams = streams;
    this.#startGuideShiftMs = this.#guideShiftMs = guideShiftMs;
    // A request the fake cannot read is not found. It must not end the test.
    this.#device.on("request", (req, res) => {
      this.#answer(req, res).catch(() => refuse(res, 404));
    });
    this.#streamServer.on("request", (req, res) => {
      try {
        if (!this.#unresponsive) this.#tune(req, res);
      } catch {
        refuse(res, 404);
      }
    });
  }

  /** Use `startFakeDevice`. */
  static async start(options: FakeDeviceOptions): Promise<FakeDevice> {
    // Before the streams, so a time it cannot read stops it at once.
    const guideShiftMs =
      options.guideTime === undefined ? 0 : guideShift(options.guideTime);
    // Both servers have their handlers before either is listening, so no
    // request can arrive too early to be answered.
    const fake = new FakeDevice(await loadStreams(), guideShiftMs);
    const port = async (server: Server, port = 0) => {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      return (server.address() as AddressInfo).port;
    };
    try {
      fake.#url = `http://127.0.0.1:${await port(fake.#device, options.port)}`;
      fake.#streamPort = await port(fake.#streamServer, options.streamPort);
    } catch (error) {
      await fake.stop();
      throw error;
    }
    return fake;
  }

  /** `discover.json`, the lineup, `status.json` and `lineup_status.json`. */
  get url(): string {
    return this.#url;
  }

  /** Streams, at `/auto/v<GuideNumber>`: the real device's port 5004. */
  get streamUrl(): string {
    return `http://127.0.0.1:${this.#streamPort}`;
  }

  /** Stands in for `https://api.hdhomerun.com/api/xmltv`. */
  get guideUrl(): string {
    return `${this.#url}/api/xmltv`;
  }

  /** Takes the controls from another process: see `README.md`. */
  get controlUrl(): string {
    return `${this.#url}/fake/control`;
  }

  /** The `DeviceAuth` that `discover.json` gives and the guide accepts. */
  get deviceAuth(): string {
    return this.#deviceAuth;
  }

  /** Closes every connection and frees both ports. */
  async stop(): Promise<void> {
    await Promise.all(
      [this.#device, this.#streamServer]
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

  setGuideTime(time: string): void {
    this.#guideShiftMs = guideShift(time);
  }

  guideRequests(): GuideRequest[] {
    return [...this.#guideRequests];
  }

  setLogo(name: string, picture: string | null): void {
    if (picture !== null && !LOGOS.has(picture)) {
      throw new Error(`no synthetic logo is called ${picture}`);
    }
    this.#logosAs.set(name, picture);
  }

  logoRequests(): string[] {
    return [...this.#logoRequests];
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
    this.#nextTuner = FIRST_TUNER;
    this.#timing = QUICK_TIMING;
    this.#receptions = new Map();
    this.#removed = new Set();
    this.#unresponsive = false;
    this.#deviceAuth = DISCOVER.DeviceAuth;
    this.#rotations = 0;
    this.#guideFailing = false;
    this.#guideShiftMs = this.#startGuideShiftMs;
    this.#guideRequests = [];
    this.#logoRequests = [];
    this.#logosAs = new Map();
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

  /** The guide, the controls, and the device's JSON endpoints. */
  async #answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const asked = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "127.0.0.1"}`,
    );
    if (asked.pathname === "/api/xmltv") {
      this.#guide(asked.searchParams.get("DeviceAuth"), asked.host, res);
      return;
    }
    if (asked.pathname.startsWith("/channels/")) {
      this.#logo(asked.pathname, res);
      return;
    }
    if (asked.pathname === "/fake/control") {
      await this.#control(req, res);
      return;
    }
    if (this.#unresponsive) return;

    // The real device writes its addresses from the name it was asked by.
    const self = `http://${asked.host}`;
    switch (asked.pathname) {
      case "/discover.json": {
        const discover = {
          ...DISCOVER,
          DeviceAuth: this.#deviceAuth,
          BaseURL: self,
          LineupURL: `${self}/lineup.json`,
        };
        sendJson(res, JSON.stringify(discover), true);
        return;
      }
      case "/lineup.json": {
        // Asked with `show=all` or without, the real lineups hold the same 98.
        const lineup = asked.searchParams.has("tuning")
          ? LINEUP_WITH_TUNING
          : LINEUP;
        const streams = `http://${asked.hostname}:${this.#streamPort}`;
        const channels = lineup
          .filter((channel) => !this.#removed.has(channel.GuideNumber))
          .map((channel) => ({
            ...channel,
            URL: `${streams}/auto/v${channel.GuideNumber}`,
          }));
        sendJson(res, JSON.stringify(channels), false);
        return;
      }
      case "/status.json":
        sendJson(res, JSON.stringify(this.tuners()), true);
        return;
      case "/lineup_status.json":
        sendJson(res, LINEUP_STATUS, false);
        return;
      default:
        refuse(res, 404);
    }
  }

  #guide(deviceAuth: string | null, host: string, res: ServerResponse): void {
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
    ).replaceAll(SILICONDUST_LOGOS, `http://${host}/channels/`);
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

  /** Stands in for Silicondust's logos, at the address the guide gives. */
  #logo(path: string, res: ServerResponse): void {
    this.#logoRequests.push(path);
    const name = /^\/channels\/([\w-]+)\.png$/.exec(path)?.[1] ?? "";
    const picture = this.#logosAs.has(name) ? this.#logosAs.get(name) : name;
    const png = LOGOS.get(picture ?? "");
    if (!png) {
      refuse(res, 404);
      return;
    }
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": png.length,
      "Cache-Control": "max-age=86400",
    });
    res.end(png);
  }

  async #control(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let status = 200;
    let body: { result?: unknown; error?: string };
    try {
      const { call, args } = CONTROL_CALL.parse(await json(req));
      const controls = this as unknown as Record<
        typeof call,
        (...args: unknown[]) => unknown
      >;
      body = { result: controls[call](...CONTROL_ARGS[call].parse(args)) };
    } catch (error) {
      status = 400;
      body = {
        error:
          error instanceof z.ZodError
            ? z.prettifyError(error)
            : error instanceof Error
              ? error.message
              : String(error),
      };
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
    const stream = this.#streams[channel.VideoCodec];
    if (outcome === "ok" && !stream) {
      // The real device plays its unprotected ATSC 3.0 channels as HEVC. The
      // server never asks for them, and there is no HEVC sample.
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
    const refusal = REFUSALS[outcome];
    const reply = setTimeout(
      () => {
        if (refusal) {
          refuse(res, 503, refusal.error);
        } else if (outcome === "dropped") {
          res.destroy();
        } else if (stream && outcome === "ok") {
          use.locked = true;
          untilClose(res);
          res.writeHead(200, {
            ...DEVICE_HEADERS,
            "Content-Type": "video/mpeg",
            "Access-Control-Allow-Origin": "*",
            "transferMode.dlna.org": "Streaming",
            "X-HDHomeRun-Resource": `tuner${tuner}`,
          });
          play(stream, res);
        }
        // A silent channel never replies.
      },
      this.#timing[refusal?.after ?? "tuneMs"],
    );
    res.on("close", () => {
      clearTimeout(reply);
      if (this.#tuners[tuner] === use) this.#tuners[tuner] = undefined;
    });
  }
}

/**
 * Starts a fake device on free ports. The first start on a machine makes the
 * sample streams with ffmpeg, which takes a few seconds.
 */
export function startFakeDevice(
  options: FakeDeviceOptions = {},
): Promise<FakeDevice> {
  return FakeDevice.start(options);
}
