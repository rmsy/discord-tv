import { deflateSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { MAX_PIXELS, readPng } from "./png";
import {
  chunk,
  encodePng,
  header,
  rawPixels,
  SIGNATURE,
  type PngSpec,
} from "./testing-png";

// What these expect was checked against two other readers on 10 Dec: ffmpeg
// for every colour type, depth, filter and interlace, and Chromium for
// `tRNS` on grey below 8 bits and on 16-bit RGB, which ffmpeg ignores.

const WIDTH = 11;
const HEIGHT = 9;

/** A different value at every pixel, from 0 to `max`. */
const varied = (x: number, y: number, n: number, max: number): number =>
  (x * 7 + y * 13 + n * 5) % (max + 1);

type Case = [
  colourType: PngSpec["colourType"],
  depth: NonNullable<PngSpec["depth"]>,
];
const CASES: Case[] = [
  [0, 1],
  [0, 2],
  [0, 4],
  [0, 8],
  [0, 16],
  [2, 8],
  [2, 16],
  [3, 1],
  [3, 2],
  [3, 4],
  [3, 8],
  [4, 8],
  [4, 16],
  [6, 8],
  [6, 16],
];
const SAMPLES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as const;
/** Four colours, so a 1-bit palette image uses two and the rest all four. */
const PALETTE = [10, 20, 30, 200, 100, 50, 0, 0, 0, 255, 255, 255];
const PALETTE_OPACITY = [0, 128];

/** Each pixel as the PNG standard says to read it, in 8-bit RGBA. */
function expected([colourType, depth]: Case, values: number[]): number[] {
  const to8 = (v: number) =>
    depth === 16 ? v >> 8 : Math.round((v * 255) / ((1 << depth) - 1));
  const [a = 0, b = 0, c = 0, d = 0] = values;
  switch (colourType) {
    case 0:
      return [to8(a), to8(a), to8(a), 255];
    case 2:
      return [to8(a), to8(b), to8(c), 255];
    case 3:
      return [...PALETTE.slice(a * 3, a * 3 + 3), PALETTE_OPACITY[a] ?? 255];
    case 4:
      return [to8(a), to8(a), to8(a), to8(b)];
    case 6:
      return [to8(a), to8(b), to8(c), to8(d)];
  }
}

describe("every colour type and bit depth", () => {
  test.each(CASES)("colour type %i at %i bits", (colourType, depth) => {
    const max =
      colourType === 3 ? Math.min(3, (1 << depth) - 1) : (1 << depth) - 1;
    const samples = (x: number, y: number) =>
      Array.from({ length: SAMPLES[colourType] }, (_, n) =>
        varied(x, y, n, max),
      );
    const want = Array.from({ length: WIDTH * HEIGHT }, (_, i) =>
      expected([colourType, depth], samples(i % WIDTH, Math.floor(i / WIDTH))),
    ).flat();

    for (const interlace of [false, true]) {
      for (const filter of [0, 1, 2, 3, 4]) {
        const image = readPng(
          encodePng({
            width: WIDTH,
            height: HEIGHT,
            colourType,
            depth,
            samples,
            filter,
            interlace,
            ...(colourType === 3
              ? { palette: PALETTE, transparency: PALETTE_OPACITY }
              : {}),
          }),
        );
        expect(image.width).toBe(WIDTH);
        expect(image.height).toBe(HEIGHT);
        expect(
          [...image.pixels],
          `filter ${filter}, interlace ${interlace}`,
        ).toEqual(want);
      }
    }
  });

  test("an interlaced image smaller than Adam7's first block", () => {
    const image = readPng(
      encodePng({
        width: 3,
        height: 1,
        colourType: 2,
        interlace: true,
        samples: (x) => [x, 0, 0],
      }),
    );
    expect([...image.pixels]).toEqual([
      0, 0, 0, 255, 1, 0, 0, 255, 2, 0, 0, 255,
    ]);
  });
});

describe("tRNS on grey and RGB", () => {
  test.each([1, 2, 4, 8, 16] as const)(
    "grey at %i bits: the one level it names is clear",
    (depth) => {
      const image = readPng(
        encodePng({
          width: 2,
          height: 1,
          colourType: 0,
          depth,
          samples: (x) => [x],
          transparency: [0, 1],
        }),
      );
      expect([image.pixels[3], image.pixels[7]]).toEqual([255, 0]);
    },
  );

  test.each([8, 16] as const)(
    "RGB at %i bits: the one colour it names is clear",
    (depth) => {
      const image = readPng(
        encodePng({
          width: 2,
          height: 1,
          colourType: 2,
          depth,
          samples: (x) => [x, 2, 3],
          transparency: [0, 1, 0, 2, 0, 3],
        }),
      );
      expect([image.pixels[3], image.pixels[7]]).toEqual([255, 0]);
    },
  );
});

describe("what is refused", () => {
  const good = encodePng({
    width: 2,
    height: 2,
    colourType: 6,
    samples: () => [1, 2, 3, 4],
  });
  const idat = (spec: PngSpec) => chunk("IDAT", deflateSync(rawPixels(spec)));
  const spec: PngSpec = {
    width: 2,
    height: 2,
    colourType: 6,
    samples: () => [1, 2, 3, 4],
  };
  const iend = chunk("IEND", []);

  test.each([
    ["nothing", Buffer.alloc(0)],
    ["text", Buffer.from("<html>Not found</html>")],
    ["a JPEG", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70])],
    ["a cut short PNG", good.subarray(0, good.length - 20)],
    ["a PNG without IEND", good.subarray(0, good.length - 12)],
    [
      "IDAT before IHDR",
      Buffer.concat([SIGNATURE, idat(spec), header(2, 2, 8, 6), iend]),
    ],
    [
      "an unknown colour type",
      Buffer.concat([SIGNATURE, header(2, 2, 8, 5), idat(spec), iend]),
    ],
    [
      "a depth its colour type lacks",
      Buffer.concat([SIGNATURE, header(2, 2, 4, 2), idat(spec), iend]),
    ],
    [
      "no width",
      Buffer.concat([SIGNATURE, header(0, 2, 8, 6), idat(spec), iend]),
    ],
    [
      "too many pixels",
      Buffer.concat([
        SIGNATURE,
        header(MAX_PIXELS + 1, 1, 8, 6),
        idat(spec),
        iend,
      ]),
    ],
    [
      "pixels that are not deflate",
      Buffer.concat([
        SIGNATURE,
        header(2, 2, 8, 6),
        chunk("IDAT", [1, 2, 3]),
        iend,
      ]),
    ],
    [
      "too few pixels",
      Buffer.concat([SIGNATURE, header(3, 2, 8, 6), idat(spec), iend]),
    ],
    [
      // A small file that unpacks to far more than its size says.
      "too many pixels for its size",
      Buffer.concat([
        SIGNATURE,
        header(2, 2, 8, 6),
        chunk("IDAT", deflateSync(Buffer.alloc(10_000_000))),
        iend,
      ]),
    ],
    [
      "an unknown filter",
      Buffer.concat([
        SIGNATURE,
        header(1, 1, 8, 6),
        chunk("IDAT", deflateSync(Buffer.from([5, 1, 2, 3, 4]))),
        iend,
      ]),
    ],
    [
      "a palette image with no palette",
      Buffer.concat([
        SIGNATURE,
        header(1, 1, 8, 3),
        chunk("IDAT", deflateSync(Buffer.from([0, 0]))),
        iend,
      ]),
    ],
    [
      "a pixel past the palette's end",
      encodePng({
        width: 1,
        height: 1,
        colourType: 3,
        palette: [1, 2, 3],
        samples: () => [1],
      }),
    ],
  ])("%s", (_name, bytes) => {
    expect(() => readPng(bytes)).toThrow(/not a PNG that can be read/);
  });
});
