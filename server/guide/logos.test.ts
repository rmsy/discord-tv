import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { channelLogoSchema } from "@discord-tv/shared";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  channelLogos,
  contrastOnBlack,
  downloadLogo,
  judgeLogo,
  logoName,
  logosBase,
  MANIFEST_FILE,
  logosToFetch,
  MAX_LOGO_BYTES,
  namedLogos,
  readKeptLogos,
  removeUnusedCopies,
  SILICONDUST_LOGOS,
  writeKeptLogos,
} from "./logos";
import { readPng } from "./png";
import { encodePng, solid } from "./testing-png";

describe("which addresses are fetched", () => {
  test.each([
    ["https://img.hdhomerun.com/channels/US19616.png", "US19616"],
    ["https://img.hdhomerun.com/channels/a_b-9.png", "a_b-9"],
    // Programme pictures are not channel logos.
    ["https://img.hdhomerun.com/titles/US19616.png", null],
    ["http://img.hdhomerun.com/channels/US19616.png", null],
    ["https://img.hdhomerun.com.evil.test/channels/US19616.png", null],
    ["https://evil.test/channels/US19616.png", null],
    ["https://img.hdhomerun.com:8443/channels/US19616.png", null],
    ["https://user@img.hdhomerun.com/channels/US19616.png", null],
    ["https://img.hdhomerun.com/channels/US19616.png?size=big", null],
    ["https://img.hdhomerun.com/channels/US19616.png#top", null],
    ["https://img.hdhomerun.com/channels/US19616.jpg", null],
    ["https://img.hdhomerun.com/channels/a/US19616.png", null],
    ["https://img.hdhomerun.com/channels/..%2FUS19616.png", null],
    ["https://img.hdhomerun.com/channels/../titles/US19616.png", null],
    ["https://img.hdhomerun.com/channels/.png", null],
    ["not an address", null],
    ["", null],
  ])("%s", (address, name) => {
    expect(logoName(address, SILICONDUST_LOGOS)).toBe(name);
  });

  test("Silicondust's guide's come from Silicondust's image host alone", () => {
    expect(logosBase("https://api.hdhomerun.com/api/xmltv")).toBe(
      SILICONDUST_LOGOS,
    );
  });

  test("a stand-in for Silicondust keeps them under /channels/ on its own host, and nothing else is fetched", () => {
    const base = logosBase("http://127.0.0.1:5555/api/xmltv");
    expect(base).toBe("http://127.0.0.1:5555/channels/");
    expect(logoName("http://127.0.0.1:5555/channels/US1.png", base)).toBe(
      "US1",
    );
    expect(logoName("http://127.0.0.1:5556/channels/US1.png", base)).toBeNull();
    expect(logoName(`${SILICONDUST_LOGOS}US1.png`, base)).toBeNull();
  });

  const icons = {
    "4.1": `${SILICONDUST_LOGOS}a.png`,
    "104.1": `${SILICONDUST_LOGOS}a.png`,
    "5.1": `${SILICONDUST_LOGOS}b.png`,
    "6.1": "https://example.com/channels/c.png",
    "7.1": `${SILICONDUST_LOGOS}d.png`,
  };
  const kept = new Map([
    [`${SILICONDUST_LOGOS}b.png`, { id: "b-1", dark: false }],
  ]);

  test("those fetched are the ones without a copy, each once", () => {
    expect(logosToFetch(icons, kept, SILICONDUST_LOGOS, false)).toEqual(
      new Set([`${SILICONDUST_LOGOS}a.png`, `${SILICONDUST_LOGOS}d.png`]),
    );
  });

  test("to check the copies, those with one are fetched too", () => {
    expect(logosToFetch(icons, kept, SILICONDUST_LOGOS, true)).toEqual(
      new Set([
        `${SILICONDUST_LOGOS}a.png`,
        `${SILICONDUST_LOGOS}b.png`,
        `${SILICONDUST_LOGOS}d.png`,
      ]),
    );
  });
});

describe("how dark a logo is (docs/findings/logos.md)", () => {
  const contrast = (png: Buffer) => contrastOnBlack(readPng(png));

  test("white is 21:1 and black 1:1, the ends of the scale", () => {
    expect(contrast(solid([255, 255, 255, 255]))).toBeCloseTo(21, 5);
    expect(contrast(solid([0, 0, 0, 255]))).toBeCloseTo(1, 5);
  });

  test("a logo with nothing that shows has no contrast, and is no logo", () => {
    const clear = solid([255, 255, 255, 0]);
    expect(contrast(clear)).toBeNull();
    expect(judgeLogo(clear)).toBeNull();
  });

  test("a partly clear pixel counts for its opacity, and a clear one not at all", () => {
    // White at half opacity beside opaque black, and a clear white pixel:
    // L = (0.5 × 1 + 1 × 0) / 1.5 = 1/3.
    const png = encodePng({
      width: 3,
      height: 1,
      colourType: 6,
      samples: (x) =>
        [
          [255, 255, 255, 128],
          [0, 0, 0, 255],
          [255, 255, 255, 0],
        ][x] ?? [],
    });
    const third = 128 / 255 / (128 / 255 + 1);
    expect(contrast(png)).toBeCloseTo((third + 0.05) / 0.05, 5);
  });

  test("it is the mean of each pixel's luminance, not the luminance of the mean colour", () => {
    // Pure red and pure green: 0.2126 and 0.7152, so a mean of 0.4639.
    const png = encodePng({
      width: 2,
      height: 1,
      colourType: 2,
      samples: (x) => (x === 0 ? [255, 0, 0] : [0, 255, 0]),
    });
    expect(contrast(png)).toBeCloseTo((0.4639 + 0.05) / 0.05, 3);
  });

  test("under 3:1 is dark, and 3:1 or more is not", () => {
    // Grey 89 is about 3.0:1: relative luminance 0.0999.
    expect(judgeLogo(solid([88, 88, 88, 255]))).toEqual({ dark: true });
    expect(judgeLogo(solid([90, 90, 90, 255]))).toEqual({ dark: false });
    // A navy logo, as COZI's measured 1.61:1, and a yellow one.
    expect(judgeLogo(solid([26, 42, 108, 255]))).toEqual({ dark: true });
    expect(judgeLogo(solid([250, 204, 21, 255]))).toEqual({ dark: false });
  });

  test("colour types without opacity, and a palette with it", () => {
    const grey = encodePng({
      width: 2,
      height: 2,
      colourType: 0,
      samples: () => [30],
    });
    expect(judgeLogo(grey)).toEqual({ dark: true });
    const rgb16 = encodePng({
      width: 2,
      height: 2,
      colourType: 2,
      depth: 16,
      samples: () => [65535, 65535, 65535],
    });
    expect(judgeLogo(rgb16)).toEqual({ dark: false });
    // Light yellow on a clear background, the clear entry being black.
    const palette = encodePng({
      width: 2,
      height: 1,
      colourType: 3,
      palette: [0, 0, 0, 250, 204, 21],
      transparency: [0],
      samples: (x) => [x],
    });
    expect(judgeLogo(palette)).toEqual({ dark: false });
    const greyAlpha = encodePng({
      width: 1,
      height: 1,
      colourType: 4,
      samples: () => [20, 255],
    });
    expect(judgeLogo(greyAlpha)).toEqual({ dark: true });
  });

  test("a file that is not a PNG it can read is no logo", () => {
    expect(judgeLogo(Buffer.from("<html>Not found</html>"))).toBeNull();
    expect(judgeLogo(Buffer.alloc(0))).toBeNull();
  });
});

describe("the copies on disk", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "discord-tv-logos-"));
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));

  test("are listed by address, and one whose file has gone is left out", async () => {
    expect(await readKeptLogos(folder)).toEqual(new Map());
    await writeFile(join(folder, "a-1.png"), "png");
    const kept = new Map([
      ["https://img.hdhomerun.com/channels/a.png", { id: "a-1", dark: false }],
      ["https://img.hdhomerun.com/channels/b.png", { id: "b-2", dark: true }],
    ]);
    await writeKeptLogos(folder, kept);
    expect(await readKeptLogos(folder)).toEqual(
      new Map([
        [
          "https://img.hdhomerun.com/channels/a.png",
          { id: "a-1", dark: false },
        ],
      ]),
    );
    expect(await readdir(folder)).not.toContain(`${MANIFEST_FILE}.partial`);
  });

  test("those the guide no longer names are dropped", () => {
    const a = { id: "a-1", dark: false };
    const b = { id: "b-1", dark: true };
    expect(
      namedLogos(
        { "4.1": "https://x/a.png" },
        new Map([
          ["https://x/a.png", a],
          ["https://x/b.png", b],
        ]),
      ),
    ).toEqual(new Map([["https://x/a.png", a]]));
  });

  test("copies no kept logo uses are deleted, and nothing else", async () => {
    const files = [
      "a-1.png",
      "a-2.png",
      "b-1.png",
      "b-2.png.partial",
      MANIFEST_FILE,
      `${MANIFEST_FILE}.partial`,
      "notes.txt",
    ];
    for (const file of files) {
      await writeFile(join(folder, file), "x");
    }
    await removeUnusedCopies(
      folder,
      new Map([["https://x/a.png", { id: "a-2", dark: false }]]),
    );
    expect((await readdir(folder)).toSorted()).toEqual([
      "a-2.png",
      MANIFEST_FILE,
      `${MANIFEST_FILE}.partial`,
      "notes.txt",
    ]);
  });

  test("a list that cannot be read rejects", async () => {
    await writeFile(join(folder, MANIFEST_FILE), "{ not json");
    await expect(readKeptLogos(folder)).rejects.toThrow();
    await writeFile(
      join(folder, MANIFEST_FILE),
      JSON.stringify({ version: 99, logos: {} }),
    );
    await expect(readKeptLogos(folder)).rejects.toThrow();
  });

  test("each channel gets the logo of its address, if there is a copy", () => {
    const light = { id: "a-1", dark: false };
    expect(
      channelLogos(
        {
          "4.1": "https://x/a.png",
          "104.1": "https://x/a.png",
          "2.1": "https://x/b.png",
        },
        new Map([["https://x/a.png", light]]),
      ),
    ).toEqual({ "4.1": light, "104.1": light });
  });
});

describe("fetching one", () => {
  const LIGHT = solid([240, 240, 240, 255]);
  let folder: string;
  let server: Server;
  let base: string;
  let handle: (path: string, res: ServerResponse) => void;
  const asked: string[] = [];

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "discord-tv-logos-"));
    asked.length = 0;
    handle = (_path, res) => res.end(LIGHT);
    server = createServer((req, res) => {
      asked.push(req.url ?? "");
      handle(req.url ?? "", res);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/channels/`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true });
  });

  const fetchOne = (name = "US1", timeoutMs?: number) =>
    downloadLogo({
      address: `${base}${name}.png`,
      base,
      folder,
      signal: new AbortController().signal,
      timeoutMs,
    });

  test("keeps a copy under an id made of its name and a hash of its bytes", async () => {
    const logo = await fetchOne();
    expect(channelLogoSchema.parse(logo)).toEqual(logo);
    expect(logo).toEqual({
      id: expect.stringMatching(/^US1-[0-9a-f]{10}$/) as string,
      dark: false,
    });
    expect(await readFile(join(folder, `${logo.id}.png`))).toEqual(LIGHT);

    // Another picture under the same address gets another id.
    handle = (_path, res) => res.end(solid([0, 0, 0, 255]));
    const changed = await fetchOne();
    expect(changed.id).not.toBe(logo.id);
    expect(changed.dark).toBe(true);
  });

  test("a reply that fails, or is no logo, is refused and nothing is kept", async () => {
    handle = (_path, res) => {
      res.statusCode = 500;
      res.end();
    };
    await expect(fetchOne()).rejects.toThrow(/answered 500/);
    handle = (_path, res) => res.end("<html>Not found</html>");
    await expect(fetchOne()).rejects.toThrow(/not a PNG that shows anything/);
    handle = (_path, res) => res.end(solid([255, 255, 255, 0]));
    await expect(fetchOne()).rejects.toThrow(/not a PNG that shows anything/);
    expect(await readdir(folder)).toEqual([]);
  });

  test("a reply over the size limit is refused, said or not", async () => {
    const big = Buffer.concat([LIGHT, Buffer.alloc(MAX_LOGO_BYTES)]);
    handle = (_path, res) => {
      res.setHeader("Content-Length", big.length);
      res.end(big);
    };
    await expect(fetchOne()).rejects.toThrow(/too large/);
    // Sent in pieces with no length.
    handle = (_path, res) => {
      res.write(big.subarray(0, 1000));
      res.end(big.subarray(1000));
    };
    await expect(fetchOne()).rejects.toThrow(/too large/);
    // Exactly the limit is fine, as far as size goes.
    handle = (_path, res) =>
      res.end(
        Buffer.concat([LIGHT, Buffer.alloc(MAX_LOGO_BYTES - LIGHT.length)]),
      );
    await expect(fetchOne()).resolves.toMatchObject({ dark: false });
  });

  test("a slow reply is given up on, on the real clock", async () => {
    handle = () => {};
    const started = Date.now();
    await expect(fetchOne("US1", 200)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
    // A body that stops halfway is given up on too.
    handle = (_path, res) => res.write(LIGHT.subarray(0, 10));
    await expect(fetchOne("US1", 200)).rejects.toThrow();
  });

  test("stops at once when the server stops", async () => {
    handle = () => {};
    const stop = new AbortController();
    const fetching = downloadLogo({
      address: `${base}US1.png`,
      base,
      folder,
      signal: stop.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop.abort(new Error("stopped"));
    await expect(fetching).rejects.toThrow("stopped");
  });

  test("follows a redirect only to an address logos come from", async () => {
    handle = (path, res) => {
      if (path === "/channels/moved.png") {
        res.writeHead(302, { Location: "/channels/US1.png" });
        res.end();
      } else if (path === "/channels/away.png") {
        res.writeHead(301, { Location: "https://evil.test/channels/US1.png" });
        res.end();
      } else if (path === "/channels/loop.png") {
        res.writeHead(302, { Location: "/channels/loop.png" });
        res.end();
      } else res.end(LIGHT);
    };
    await expect(fetchOne("moved")).resolves.toMatchObject({
      id: expect.stringMatching(/^moved-/) as string,
    });
    await expect(fetchOne("away")).rejects.toThrow(
      /redirects to https:\/\/evil.test/,
    );
    asked.length = 0;
    await expect(fetchOne("loop")).rejects.toThrow(/redirects/);
    expect(asked).toHaveLength(4);
  });

  test("an address logos do not come from is never fetched", async () => {
    await expect(
      downloadLogo({
        address: "https://evil.test/channels/US1.png",
        base,
        folder,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/not an address/);
    expect(asked).toEqual([]);
  });
});
