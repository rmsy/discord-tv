// Every setting of the home server. `loadConfig` is the only place the
// environment is read, and later tickets add no keys. The one exception is
// SENTRY_DSN, which `server/instrument.ts` reads before anything else loads;
// `loadConfig` still checks it, so a wrong one is said plainly.
import { isIP } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Encoder, SessionSettings } from "./core";

export interface Config {
  /** Where the home server listens. 0 lets the system pick a free port. */
  port: number;
  /** The address it listens on. Caddy reaches it on this Mac (D20). */
  host: string;
  /** What a link must carry (A2). Never logged. */
  passcode: string;
  /** The one origin allowed by CORS: where the site is served (S3). */
  siteOrigin: string;
  /** The HDHomeRun's own address, where its JSON is, without a trailing slash. */
  deviceUrl: string;
  /**
   * Where the device's streams are: `<deviceStreamUrl>/auto/v<GuideNumber>`.
   * Port 5004 of the device, except on the fake device in tests.
   */
  deviceStreamUrl: string;
  encoder: Encoder;
  ffmpegPath: string;
  /** Each channel that is on has its own folder inside this one. */
  hlsDir: string;
  /** Where the guide is downloaded from. `DeviceAuth` is added as a query. */
  guideUrl: string;
  /** Where the parsed guide is kept, through a restart of the Mac too. */
  guideCacheDir: string;
  /** `idleTimeoutMs` and `idleGraceMs` come from the environment. */
  sessions: SessionSettings;
  /** The length of one HLS segment (S1). */
  segmentSeconds: number;
  /** How far behind the server's clock every page plays (T5). */
  targetDelayMs: number;
}

/** What `loadConfig` reads, with what each is for. */
export const SETTINGS = {
  PASSCODE: "the passcode that friends' links carry",
  DEVICE_URL: "the HDHomeRun's address, such as http://192.168.1.50",
  DEVICE_STREAM_URL: "where the device's streams are",
  SITE_ORIGIN: "where the site is served, such as https://tv.isaacmoore.me",
  ENCODER: "what ffmpeg encodes the picture with",
  FFMPEG_PATH: "the ffmpeg to run",
  HLS_DIR: "the folder for the streams' files",
  GUIDE_URL: "where the guide is downloaded from",
  GUIDE_CACHE_DIR: "the folder the guide is kept in",
  IDLE_TIMEOUT_MS:
    'how long nobody touches the page before "Still watching?", in milliseconds',
  IDLE_GRACE_MS: 'how long "Still watching?" waits, in milliseconds',
  PORT: "the port to listen on",
  HOST: "the address to listen on, such as 127.0.0.1",
  SENTRY_DSN:
    "where the server reports its errors: the DSN on the Client Keys page of the discord-tv-server project in Sentry",
} as const;
export type Setting = keyof typeof SETTINGS;

/**
 * True for a Sentry DSN, such as `https://<key>@o1.ingest.us.sentry.io/2`:
 * an http or https address with a key as its user and the project's number
 * at the end of its path.
 */
export function isSentryDsn(value: string): boolean {
  const url = URL.parse(value);
  return (
    url !== null &&
    /^https?:$/.test(url.protocol) &&
    url.username !== "" &&
    url.password === "" &&
    !url.search &&
    !url.hash &&
    /\/\d+$/.test(url.pathname)
  );
}

/** One line for every setting that is missing or wrong. */
export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(
      ["The home server's settings are not right:", ...problems].join("\n  "),
    );
    this.name = "ConfigError";
  }
}

const DEVICE_STREAM_PORT = 5004;

/**
 * @param platform What the server runs on, which decides the encoder when
 *   the settings do not.
 * @throws {ConfigError} naming every setting that is missing or wrong, not
 *   only the first.
 */
export function loadConfig(
  env: Readonly<Partial<Record<Setting, string>>>,
  platform: NodeJS.Platform = process.platform,
): Config {
  const problems: string[] = [];
  const problem = (name: Setting, what: string): void => {
    problems.push(`${name} ${what}. It is ${SETTINGS[name]}.`);
  };
  /** A setting left empty counts as not set. */
  const read = (name: Setting): string | undefined => env[name] || undefined;
  const quoted = (name: Setting): string => JSON.stringify(env[name]);

  /**
   * An http or https address, or null after noting what is wrong with it.
   * `bare` is for an address that others are built on: no path and no query.
   */
  const address = (
    name: Setting,
    { fallback, bare = false }: { fallback?: string; bare?: boolean } = {},
  ): URL | null => {
    const value = read(name) ?? fallback;
    if (value === undefined) return null;
    const url = URL.parse(value);
    if (
      !url ||
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.hash
    ) {
      problem(name, `must be an http or https address, not ${quoted(name)}`);
      return null;
    }
    if (bare && (url.pathname !== "/" || url.search)) {
      problem(name, `must have no path, not ${quoted(name)}`);
      return null;
    }
    return url;
  };
  const withoutTrailingSlash = (url: URL | null): string =>
    url ? url.href.replace(/\/+$/, "") : "";
  const wholeNumber = (
    name: Setting,
    fallback: number,
    min: number,
    max = Number.MAX_SAFE_INTEGER,
  ): number => {
    const value = read(name);
    if (value === undefined) return fallback;
    const number = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!(number >= min && number <= max)) {
      const most = max === Number.MAX_SAFE_INTEGER ? "" : ` and at most ${max}`;
      problem(
        name,
        `must be a whole number, at least ${min}${most}, not ${quoted(name)}`,
      );
    }
    return number;
  };

  // The passcode's own value is never put in a message.
  const passcode = env.PASSCODE ?? "";
  if (passcode.trim() === "") problem("PASSCODE", "is not set");

  if (read("DEVICE_URL") === undefined) problem("DEVICE_URL", "is not set");
  const device = address("DEVICE_URL", { bare: true });
  // Port 5004 of the device, unless told otherwise.
  const deviceStream =
    address("DEVICE_STREAM_URL", { bare: true }) ??
    (device && URL.parse(`http://${device.hostname}:${DEVICE_STREAM_PORT}`));

  const site = address("SITE_ORIGIN", {
    bare: true,
    fallback: "https://tv.isaacmoore.me",
  });

  // VideoToolbox on the Mac, x264 wherever there is none (D21).
  const encoder =
    read("ENCODER") ?? (platform === "darwin" ? "videotoolbox" : "x264");
  if (encoder !== "x264" && encoder !== "videotoolbox") {
    problem(
      "ENCODER",
      `must be x264 or videotoolbox, not ${quoted("ENCODER")}`,
    );
  }

  // Gone after a restart of the Mac, which is right for these.
  const hlsDir = resolve(
    read("HLS_DIR") ?? join(tmpdir(), "discord-tv", "hls"),
  );
  if (hlsDir.includes("%")) {
    // ffmpeg reads % in these paths as a place to put a number. The whole
    // path is shown: the % may be in the folder the server was started in,
    // or in the temp folder.
    const path = JSON.stringify(hlsDir);
    problem(
      "HLS_DIR",
      read("HLS_DIR") === undefined
        ? `must be set, because the temp folder's path has a %: ${path}`
        : `must be a folder whose path has no %, not ${path}`,
    );
  }

  // An address and not a name, so it cannot fail to resolve once started.
  const host = read("HOST") ?? "127.0.0.1";
  if (!isIP(host)) {
    problem("HOST", `must be an IPv4 or IPv6 address, not ${quoted("HOST")}`);
  }

  // Read by server/instrument.ts, which reports nothing when it is wrong.
  const sentryDsn = read("SENTRY_DSN");
  if (sentryDsn !== undefined && !isSentryDsn(sentryDsn)) {
    problem("SENTRY_DSN", `must be a Sentry DSN, not ${quoted("SENTRY_DSN")}`);
  }

  const config: Config = {
    port: wholeNumber("PORT", 8080, 1, 65535),
    host,
    passcode,
    siteOrigin: site?.origin ?? "",
    deviceUrl: withoutTrailingSlash(device),
    deviceStreamUrl: withoutTrailingSlash(deviceStream),
    encoder: encoder as Encoder,
    ffmpegPath: read("FFMPEG_PATH") ?? "ffmpeg",
    hlsDir,
    guideUrl: withoutTrailingSlash(
      address("GUIDE_URL", {
        fallback: "https://api.hdhomerun.com/api/xmltv",
      }),
    ),
    guideCacheDir: resolve(
      read("GUIDE_CACHE_DIR") ??
        join(homedir(), ".cache", "discord-tv", "guide"),
    ),
    sessions: {
      heartbeatIntervalMs: 10_000,
      // Three heartbeats in a row have to go missing, and the third has
      // half an interval to arrive late.
      heartbeatTimeoutMs: 35_000,
      idleTimeoutMs: wholeNumber("IDLE_TIMEOUT_MS", 2 * 60 * 60 * 1000, 1),
      idleGraceMs: wholeNumber("IDLE_GRACE_MS", 60 * 1000, 1),
    },
    segmentSeconds: 2,
    targetDelayMs: 8000,
  };
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}
