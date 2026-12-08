import { request } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import {
  errorStatus,
  routes,
  withPasscodeQuery,
  type ChannelNumber,
  type WatchResponse,
} from "@discord-tv/shared";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import {
  audioPlaylist,
  ENTRY_PLAYLIST,
  FFMPEG_MASTER_PLAYLIST,
  VIDEO_PLAYLIST,
} from "../core";
import { ensureSamples } from "../testing";
import {
  startTestServer,
  TEST_PASSCODE,
  type TestServer,
} from "../testing/harness";

/** What a file planted where no page may read it holds. */
const SECRET = "not for any page";

let server: TestServer;
/** The channel that is on, and one that is not. */
let channel: ChannelNumber;
let off: ChannelNumber;
let watching: WatchResponse;

const post = (on: TestServer, path: string, body: unknown): Promise<Response> =>
  on.fetch(path, { method: "POST", body: JSON.stringify(body) });

/**
 * No channel is written down here: these are the device's own. The sample
 * for an MPEG-2 channel has two audio tracks and starts soonest.
 */
const channelsOf = (on: TestServer): ChannelNumber[] =>
  on.runtime.state.channels
    .filter((entry) => entry.videoCodec === "MPEG2")
    .map((entry) => entry.number);

/** As a page's player asks: the passcode in the query and nowhere else. */
const get = (path: string, init: RequestInit = {}): Promise<Response> =>
  server.fetch(withPasscodeQuery(path, TEST_PASSCODE), {
    ...init,
    passcode: null,
  });

const inChannel = (file: string, of: ChannelNumber = channel): string =>
  `${routes.hls}/${of}/${file}`;

/** The addresses a playlist lists, from the folder the playlist is in. */
const listed = (playlist: string): string[] =>
  playlist.split("\n").filter((line) => line !== "" && !line.startsWith("#"));

/** A file that was served, as its kind, never to be kept. */
function expectServed(response: Response, contentType: string): void {
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe(contentType);
  // A playlist changes every segment, and a segment's name is used again
  // the next time its channel starts.
  expect(response.headers.get("Cache-Control")).toBe("no-store");
}

const PLAYLIST = "application/vnd.apple.mpegurl";

beforeAll(async () => {
  await ensureSamples();
  server = await startTestServer({ config: { segmentSeconds: 1 } });
  [channel = "", off = ""] = channelsOf(server);
  const response = await post(server, routes.watch, { channel });
  expect(response.status).toBe(200);
  watching = (await response.json()) as WatchResponse;

  // Files outside the channel's folder, where a path that climbs would
  // land: beside it, in a channel that is not on, and above them all.
  const { hlsDir } = server.config;
  await mkdir(join(hlsDir, off), { recursive: true });
  await Promise.all(
    [
      join(hlsDir, "secret.ts"),
      join(hlsDir, "secret.m3u8"),
      join(hlsDir, off, ENTRY_PLAYLIST),
      join(dirname(hlsDir), "secret.ts"),
      join(hlsDir, channel, "secret.txt"),
    ].map((path) => writeFile(path, SECRET)),
  );
}, 120_000);
afterAll(() => server.stop());

describe("a channel's HLS files, on the whole server", () => {
  test("the playlist the watch answer names is served, never to be cached", async () => {
    const response = await get(watching.playlistPath);

    expectServed(response, PLAYLIST);
    // The site's player may read it.
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      server.config.siteOrigin,
    );
    const playlist = await response.text();
    expect(playlist).toMatch(/^#EXTM3U\n/);
    expect(listed(playlist)).toEqual([VIDEO_PLAYLIST]);
    // The audio tracks are listed in their own lines.
    expect(playlist).toContain(`URI="${audioPlaylist(0)}"`);
  });

  test.each([
    ["the picture", VIDEO_PLAYLIST],
    ["an audio track", audioPlaylist(1)],
  ])("%s's playlist and a segment of it are served", async (_, name) => {
    const response = await get(inChannel(name));

    expectServed(response, PLAYLIST);
    const segments = listed(await response.text());
    expect(segments.length).toBeGreaterThan(0);

    // A segment's address is beside its playlist.
    const segment = await get(inChannel(join(dirname(name), segments[0]!)));

    expectServed(segment, "video/mp2t");
    expect(segment.headers.get("Access-Control-Allow-Origin")).toBe(
      server.config.siteOrigin,
    );
    const bytes = new Uint8Array(await segment.arrayBuffer());
    expect(Number(segment.headers.get("Content-Length"))).toBe(bytes.length);
    // A transport stream: every 188 byte packet starts with 0x47.
    expect(bytes.length).toBeGreaterThan(188);
    expect(bytes.length % 188).toBe(0);
    expect(bytes[0]).toBe(0x47);
    expect(bytes[188]).toBe(0x47);
  });

  test("the passcode in the header opens them too", async () => {
    const response = await server.fetch(watching.playlistPath);
    expect(response.status).toBe(200);
  });

  test("a HEAD request gets the headers and no body", async () => {
    const response = await get(watching.playlistPath, { method: "HEAD" });

    expectServed(response, PLAYLIST);
    expect(await response.text()).toBe("");
  });

  test.each([
    ["no passcode", null],
    ["a wrong passcode", "not the passcode"],
  ])("a playlist and a segment are refused with %s", async (_, passcode) => {
    const [segment = ""] = listed(
      await (await get(inChannel(VIDEO_PLAYLIST))).text(),
    );
    for (const path of [
      watching.playlistPath,
      inChannel(VIDEO_PLAYLIST),
      inChannel(join(dirname(VIDEO_PLAYLIST), segment)),
    ]) {
      const asked =
        passcode === null ? path : withPasscodeQuery(path, passcode);
      const response = await server.fetch(asked, { passcode: null });

      expect(response.status, path).toBe(errorStatus.unauthorized);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
  });

  /**
   * A request whose address goes out exactly as written. `fetch` tidies a
   * path that climbs before it sends it.
   */
  const getAsWritten = (
    path: string,
  ): Promise<{ status: number; body: string }> =>
    new Promise((resolve, reject) => {
      const { hostname, port } = new URL(server.url);
      request(
        {
          hostname,
          port,
          path: withPasscodeQuery(path, TEST_PASSCODE),
          headers: { Origin: server.config.siteOrigin },
        },
        (response) => {
          text(response).then(
            (body) => resolve({ status: response.statusCode ?? 0, body }),
            reject,
          );
        },
      )
        .on("error", reject)
        .end();
    });

  test("the address reaches the server as the test wrote it", async () => {
    // Or the test below proves nothing.
    const served = await getAsWritten(inChannel(VIDEO_PLAYLIST));
    expect(served.status).toBe(200);
    expect(served.body).toMatch(/^#EXTM3U\n/);
  });

  test.each([
    ["climbs out with ..", () => inChannel("../secret.ts")],
    ["climbs out twice", () => inChannel("../../secret.ts")],
    ["climbs from inside a folder", () => inChannel("0/../../secret.ts")],
    ["climbs into another channel", () => inChannel(`../${off}/index.m3u8`)],
    ["hides the dots", () => inChannel("%2e%2e/secret.ts")],
    ["hides the slash", () => inChannel("..%2Fsecret.ts")],
    ["hides both", () => inChannel("%2e%2e%2fsecret.ts")],
    ["hides the dots twice over", () => inChannel("%252e%252e/secret.ts")],
    ["climbs with a backslash", () => inChannel("..\\secret.ts")],
    [
      "climbs past a real file",
      () => inChannel("0/index.m3u8/../../../secret.ts"),
    ],
    ["names the channel's folder from above", () => `${routes.hls}/secret.ts`],
    ["names a playlist beside the channels", () => `${routes.hls}/secret.m3u8`],
    ["puts .. in place of the channel", () => `${routes.hls}/../secret.ts`],
    [
      "names a file by its whole path",
      () => inChannel(join(server.config.hlsDir, "secret.ts")),
    ],
    [
      "names a file by its whole path, after two slashes",
      () => `${inChannel("")}/${join(server.config.hlsDir, "secret.ts")}`,
    ],
    ["ends a name with a null", () => inChannel("../secret.ts%00.ts")],
    ["names a file that is neither kind", () => inChannel("secret.txt")],
    ["names a file ffmpeg is still writing", () => inChannel("index.m3u8.tmp")],
    ["names a folder", () => inChannel("0")],
    ["names a folder with a slash", () => inChannel("0/")],
    ["names the channel alone", () => `${routes.hls}/${channel}`],
    ["names nothing", () => `${routes.hls}/`],
  ])("an address that %s is refused", async (_, address) => {
    const { status, body } = await getAsWritten(address());

    // Refused here, by what is in front of this route, or after the address
    // was tidied into one that names nothing. Never served.
    expect([400, 404]).toContain(status);
    expect(body).not.toContain(SECRET);
    expect(body).not.toContain("#EXTM3U");
  });

  test.each([
    ["a segment that is not there", () => inChannel("0/seg_99999.ts")],
    ["a playlist that is not there", () => inChannel("9/index.m3u8")],
    ["a folder named like a playlist", () => inChannel("0.m3u8")],
    [
      "a name too long to be a file's",
      () => inChannel(`${"a".repeat(300)}.ts`),
    ],
    [
      "a channel nobody is on, whatever is in its folder",
      () => inChannel(ENTRY_PLAYLIST, off),
    ],
    [
      "a channel written another way",
      () => inChannel(ENTRY_PLAYLIST, `0${channel}`),
    ],
    [
      "a channel the device does not have",
      () => inChannel(ENTRY_PLAYLIST, "9999.9"),
    ],
  ])("%s is a 404", async (_, address) => {
    const response = await get(address());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "unknown_channel" });
  });

  test("ffmpeg's own master playlist is there, since pages may read the folder", async () => {
    const response = await get(inChannel(FFMPEG_MASTER_PLAYLIST));
    expect(response.status).toBe(200);
  });
});

describe("a channel that is not on", () => {
  let other: TestServer;
  beforeAll(async () => {
    other = await startTestServer({ config: { segmentSeconds: 1 } });
  });
  afterAll(() => other.stop());

  test("serves nothing while it starts, and nothing once its last viewer has left", async () => {
    const [starting = ""] = channelsOf(other);
    const playlist = (): Promise<Response> =>
      other.fetch(inChannel(ENTRY_PLAYLIST, starting));
    expect((await playlist()).status).toBe(404);

    const asked = post(other, routes.watch, { channel: starting });
    // It has its tuner and its folder, and no picture yet.
    await vi.waitFor(
      () => expect(other.logs.join("\n")).toContain("transcode_started"),
      { timeout: 10_000 },
    );
    expect((await playlist()).status).toBe(404);

    const { sessionId } = (await (await asked).json()) as WatchResponse;
    expect((await playlist()).status).toBe(200);

    await post(other, routes.leave, { sessionId });
    expect((await playlist()).status).toBe(404);
  }, 60_000);
});
