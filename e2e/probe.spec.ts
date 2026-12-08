/* eslint-disable */
// @ts-nocheck
// TEMPORARY: removed before review. Proves that both browsers launch on the
// CI runner and reports whether each can play an H.264 and AAC HLS stream
// through hls.js, which tickets 39 to 41 depend on.
import { execFileSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdtempSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { expect, test } from "@playwright/test";

const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
};

let server: Server;
let origin: string;

test.beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-"));
  execFileSync("ffmpeg", [
    ..."-hide_banner -loglevel error -f lavfi -i testsrc2=size=640x360:rate=30".split(
      " ",
    ),
    ..."-f lavfi -i sine=frequency=440 -t 12 -c:v libx264 -preset ultrafast".split(
      " ",
    ),
    ..."-pix_fmt yuv420p -g 60 -c:a aac -f hls -hls_time 2 -hls_list_size 0".split(
      " ",
    ),
    join(dir, "live.m3u8"),
  ]);
  const require = createRequire(join(process.cwd(), "site", "package.json"));
  const hls = require.resolve("hls.js/dist/hls.min.js");
  writeFileSync(
    join(dir, "index.html"),
    `<video id="v" muted playsinline></video><script src="/hls.min.js"></script>`,
  );
  server = createServer((req, res) => {
    const name = (req.url ?? "/").split("?")[0] ?? "/";
    const file =
      name === "/hls.min.js"
        ? hls
        : join(dir, name === "/" ? "index.html" : name);
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": types[extname(file)] ?? "application/octet-stream",
    });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => {
  server.close();
});

test("plays H.264 and AAC HLS through hls.js", async ({
  page,
  browserName,
}) => {
  await page.goto(origin);
  const support = await page.evaluate(() => {
    const video = document.createElement("video");
    const mime = 'video/mp4; codecs="avc1.64001f, mp4a.40.2"';
    return {
      mediaSource: typeof MediaSource !== "undefined",
      managedMediaSource: "ManagedMediaSource" in window,
      mseH264Aac:
        typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(mime),
      nativeHls: video.canPlayType("application/vnd.apple.mpegurl"),
      hlsJsSupported: Hls.isSupported() as boolean,
    };
  });
  console.log(`PROBE ${browserName} support ${JSON.stringify(support)}`);

  const played = await page.evaluate(async () => {
    const video = document.querySelector("video")!;
    const errors: string[] = [];
    const hls = new Hls();
    hls.on(
      Hls.Events.ERROR,
      (_: unknown, data: { details: string; fatal: boolean }) =>
        errors.push(`${data.details}${data.fatal ? " (fatal)" : ""}`),
    );
    hls.loadSource("/live.m3u8");
    hls.attachMedia(video);
    await video.play().catch((error: unknown) => errors.push(String(error)));
    await new Promise((resolve) => setTimeout(resolve, 4000));
    return {
      currentTime: video.currentTime,
      width: video.videoWidth,
      readyState: video.readyState,
      audioTracks: hls.audioTracks.length as number,
      errors,
    };
  });
  console.log(`PROBE ${browserName} played ${JSON.stringify(played)}`);

  expect(played.width).toBe(640);
  expect(played.currentTime).toBeGreaterThan(1);
});
