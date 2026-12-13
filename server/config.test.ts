import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ConfigError, loadConfig, SETTINGS, type Setting } from "./config";

type Env = Partial<Record<Setting, string>>;

/** The two settings that have no default. */
const REQUIRED: Env = {
  PASSCODE: "a passcode nobody should read",
  DEVICE_URL: "http://192.168.1.50",
};

/** What `loadConfig` refuses the settings with. */
function refusal(env: Env): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("The settings were accepted.");
}
const problems = (env: Env): readonly string[] => refusal(env).problems;

describe("with only what has no default", () => {
  const config = loadConfig(REQUIRED, "darwin");

  test("the site, the guide and the port are the real ones", () => {
    expect(config).toMatchObject({
      passcode: REQUIRED.PASSCODE,
      siteOrigin: "https://tv.isaacmoore.me",
      guideUrl: "https://api.hdhomerun.com/api/xmltv",
      port: 8080,
      host: "127.0.0.1",
      encoder: "videotoolbox",
      ffmpegPath: "ffmpeg",
    });
  });

  test("the streams are on port 5004 of the device", () => {
    expect(config.deviceUrl).toBe("http://192.168.1.50");
    expect(config.deviceStreamUrl).toBe("http://192.168.1.50:5004");
  });

  test("the idle time is 2 hours and its grace 60 seconds", () => {
    expect(config.sessions.idleTimeoutMs).toBe(2 * 60 * 60 * 1000);
    expect(config.sessions.idleGraceMs).toBe(60 * 1000);
    expect(config.sessions.heartbeatTimeoutMs).toBeGreaterThan(
      config.sessions.heartbeatIntervalMs,
    );
  });

  test("the streams' files are in the temp folder, and the guide is not", () => {
    expect(config.hlsDir).toBe(join(tmpdir(), "discord-tv", "hls"));
    expect(config.guideCacheDir).toBe(
      join(homedir(), ".cache", "discord-tv", "guide"),
    );
  });
});

test("every setting is read from the environment", () => {
  const config = loadConfig({
    PASSCODE: "open up",
    DEVICE_URL: "http://hdhomerun.local/",
    DEVICE_STREAM_URL: "http://127.0.0.1:40123/",
    SITE_ORIGIN: "http://localhost:5173/",
    ENCODER: "videotoolbox",
    FFMPEG_PATH: "/opt/homebrew/bin/ffmpeg",
    HLS_DIR: "/var/tmp/tv/hls",
    GUIDE_URL: "http://127.0.0.1:40122/api/xmltv",
    GUIDE_CACHE_DIR: "relative/guide",
    IDLE_TIMEOUT_MS: "5000",
    IDLE_GRACE_MS: "250",
    PORT: "9000",
    HOST: "0.0.0.0",
    SENTRY_DSN: "https://public@o1.ingest.us.sentry.io/2",
  } satisfies Record<Setting, string>);

  expect(config).toMatchObject({
    passcode: "open up",
    deviceUrl: "http://hdhomerun.local",
    deviceStreamUrl: "http://127.0.0.1:40123",
    siteOrigin: "http://localhost:5173",
    encoder: "videotoolbox",
    ffmpegPath: "/opt/homebrew/bin/ffmpeg",
    hlsDir: "/var/tmp/tv/hls",
    guideUrl: "http://127.0.0.1:40122/api/xmltv",
    guideCacheDir: resolve("relative/guide"),
    port: 9000,
    host: "0.0.0.0",
  });
  expect(config.sessions).toMatchObject({
    idleTimeoutMs: 5000,
    idleGraceMs: 250,
  });
});

test("the encoder is VideoToolbox on a Mac and x264 elsewhere, unless set", () => {
  expect(loadConfig(REQUIRED, "darwin").encoder).toBe("videotoolbox");
  expect(loadConfig(REQUIRED, "linux").encoder).toBe("x264");
  expect(loadConfig({ ...REQUIRED, ENCODER: "x264" }, "darwin").encoder).toBe(
    "x264",
  );
});

test("a setting left empty counts as not set", () => {
  expect(
    loadConfig({ ...REQUIRED, PORT: "", SITE_ORIGIN: "", HOST: "" }),
  ).toMatchObject({
    port: 8080,
    siteOrigin: "https://tv.isaacmoore.me",
    host: "127.0.0.1",
  });
});

test.each(["192.168.1.20", "::1", "::", "fd00::20"])(
  "the server can listen on %s",
  (HOST) => {
    expect(loadConfig({ ...REQUIRED, HOST }).host).toBe(HOST);
  },
);

test("a name is refused, with an address to give instead", () => {
  expect(problems({ ...REQUIRED, HOST: "localhost" })).toEqual([
    'HOST must be an IPv4 or IPv6 address, not "localhost". It is the address to listen on, such as 127.0.0.1.',
  ]);
});

test("the streams of a device with an IPv6 address are on its port 5004", () => {
  const config = loadConfig({ ...REQUIRED, DEVICE_URL: "http://[fd00::50]" });
  expect(config.deviceStreamUrl).toBe("http://[fd00::50]:5004");
});

describe("the server refuses to start without a passcode", () => {
  test.each([
    ["missing", {}],
    ["empty", { PASSCODE: "" }],
    ["only spaces", { PASSCODE: "   " }],
  ])("%s", (_, passcode) => {
    const env: Env = { DEVICE_URL: REQUIRED.DEVICE_URL, ...passcode };
    expect(problems(env)).toEqual([
      "PASSCODE is not set. It is the passcode that friends' links carry.",
    ]);
  });
});

test("the device's address has no default", () => {
  expect(problems({ PASSCODE: REQUIRED.PASSCODE })).toEqual([
    expect.stringMatching(/^DEVICE_URL is not set\. It is the HDHomeRun's/),
  ]);
});

describe("a value that is wrong is named, with what it must be", () => {
  test.each<[Setting, string, string]>([
    ["DEVICE_URL", "192.168.1.50", "must be an http or https address"],
    ["DEVICE_URL", "ftp://192.168.1.50", "must be an http or https address"],
    [
      "DEVICE_URL",
      "http://admin@192.168.1.50",
      "must be an http or https address",
    ],
    [
      "DEVICE_URL",
      "http://:pw@192.168.1.50",
      "must be an http or https address",
    ],
    ["DEVICE_URL", "http://192.168.1.50/lineup.json", "must have no path"],
    ["DEVICE_STREAM_URL", "5004", "must be an http or https address"],
    ["DEVICE_STREAM_URL", "http://192.168.1.50:5004/auto", "must have no path"],
    ["DEVICE_STREAM_URL", "http://192.168.1.50:5004?a=1", "must have no path"],
    [
      "GUIDE_URL",
      "https://api.hdhomerun.com/api/xmltv#top",
      "must be an http or https address",
    ],
    ["GUIDE_URL", "api.hdhomerun.com", "must be an http or https address"],
    ["SITE_ORIGIN", "tv.isaacmoore.me", "must be an http or https address"],
    ["SITE_ORIGIN", "https://tv.isaacmoore.me/watch", "must have no path"],
    ["SITE_ORIGIN", "https://tv.isaacmoore.me/?a=1", "must have no path"],
    ["ENCODER", "h264", "must be x264 or videotoolbox"],
    ["ENCODER", "X264", "must be x264 or videotoolbox"],
    ["PORT", "http", "must be a whole number, at least 1 and at most 65535"],
    ["PORT", "0", "must be a whole number, at least 1 and at most 65535"],
    ["PORT", "65536", "must be a whole number, at least 1 and at most 65535"],
    ["PORT", "80.5", "must be a whole number, at least 1 and at most 65535"],
    [
      "HLS_DIR",
      "/Users/someone/tv 100%/hls",
      "must be a folder whose path has no %",
    ],
    ["IDLE_TIMEOUT_MS", "2h", "must be a whole number, at least 1"],
    ["IDLE_TIMEOUT_MS", "0", "must be a whole number, at least 1"],
    ["IDLE_GRACE_MS", "-60", "must be a whole number, at least 1"],
    ["HOST", "localhost", "must be an IPv4 or IPv6 address"],
    ["HOST", "tv-home.isaacmoore.me", "must be an IPv4 or IPv6 address"],
    ["HOST", "127.0.0.1:8080", "must be an IPv4 or IPv6 address"],
    ["HOST", "[::1]", "must be an IPv4 or IPv6 address"],
    ["HOST", "256.0.0.1", "must be an IPv4 or IPv6 address"],
    ["SENTRY_DSN", "https://sentry.io/2", "must be a Sentry DSN"],
    ["SENTRY_DSN", "public@o1.ingest.sentry.io/2", "must be a Sentry DSN"],
    [
      "SENTRY_DSN",
      "https://public@o1.ingest.sentry.io/discord-tv-server",
      "must be a Sentry DSN",
    ],
    [
      "SENTRY_DSN",
      "https://public:secret@o1.ingest.sentry.io/2",
      "must be a Sentry DSN",
    ],
  ])("%s=%s", (name, value, what) => {
    expect(problems({ ...REQUIRED, [name]: value })).toEqual([
      `${name} ${what}, not ${JSON.stringify(value)}. It is ${SETTINGS[name]}.`,
    ]);
  });
});

describe("the whole path of the folder for the streams' files is checked", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("a percent sign in a path given from where the server starts", () => {
    const HLS_DIR = "tv 100%/hls";
    expect(problems({ ...REQUIRED, HLS_DIR })).toEqual([
      `HLS_DIR must be a folder whose path has no %, not ${JSON.stringify(resolve(HLS_DIR))}. It is ${SETTINGS.HLS_DIR}.`,
    ]);
  });

  test("a percent sign in the temp folder, when the setting is not set", () => {
    vi.stubEnv("TMPDIR", "/tmp/100%");
    expect(problems(REQUIRED)).toEqual([
      `HLS_DIR must be set, because the temp folder's path has a %: "/tmp/100%/discord-tv/hls". It is ${SETTINGS.HLS_DIR}.`,
    ]);
  });
});

test("everything wrong is said at once, and the passcode is never repeated", () => {
  const env: Env = {
    PASSCODE: "a passcode nobody should read",
    DEVICE_URL: "hdhomerun",
    PORT: "eighty",
    ENCODER: "fast",
    HOST: "localhost",
  };
  const { problems: found, message } = refusal(env);
  expect(found.map((line) => line.split(" ")[0])).toEqual([
    "DEVICE_URL",
    "ENCODER",
    "HOST",
    "PORT",
  ]);
  expect(message).toContain("The home server's settings are not right:");
  for (const line of found) expect(message).toContain(line);
  expect(message).not.toContain("nobody should read");
});
