// Writes synthetic PNGs for the tests of `png.ts` and `logos.ts`: every
// colour type, bit depth, filter and interlace, from plain sample values.
// Only tests use it.
import { crc32, deflateSync } from "node:zlib";

export interface PngSpec {
  width: number;
  height: number;
  /** 0 grey, 2 RGB, 3 palette, 4 grey and opacity, 6 RGB and opacity. */
  colourType: 0 | 2 | 3 | 4 | 6;
  depth?: 1 | 2 | 4 | 8 | 16;
  /** Each pixel's samples, row by row, at `depth` bits each. */
  samples: (x: number, y: number) => number[];
  /** RGB triples, for colour type 3. */
  palette?: number[];
  /** The `tRNS` chunk's bytes. */
  transparency?: number[];
  /** The filter every row uses, 0 to 4. */
  filter?: number;
  interlace?: boolean;
}

const SAMPLES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as const;

const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

export function chunk(type: string, data: Uint8Array | number[]): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(data)]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function header(
  width: number,
  height: number,
  depth: number,
  colourType: number,
  interlace = 0,
): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data.set([depth, colourType, 0, 0, interlace], 8);
  return chunk("IHDR", data);
}

/** One row of samples packed at `depth` bits, most significant first. */
function pack(values: number[], depth: number): number[] {
  if (depth === 8) return values;
  if (depth === 16) return values.flatMap((v) => [v >> 8, v & 255]);
  const bytes = new Array<number>(Math.ceil((values.length * depth) / 8)).fill(
    0,
  );
  values.forEach((value, i) => {
    const bit = i * depth;
    bytes[bit >> 3] =
      (bytes[bit >> 3] ?? 0) | (value << (8 - depth - (bit & 7)));
  });
  return bytes;
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Filters one row against the one above it. */
function filterRow(
  row: number[],
  above: number[],
  filter: number,
  step: number,
) {
  return row.map((x, i) => {
    const a = i >= step ? (row[i - step] ?? 0) : 0;
    const b = above[i] ?? 0;
    const c = i >= step ? (above[i - step] ?? 0) : 0;
    const predicted = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter] ?? 0;
    return (x - predicted) & 255;
  });
}

/** The image's IDAT data, before compression. */
export function rawPixels(spec: PngSpec): Buffer {
  const { width, height, colourType, samples, filter = 0 } = spec;
  const depth = spec.depth ?? 8;
  const step = Math.max(1, (SAMPLES[colourType] * depth) >> 3);
  const passes = spec.interlace ? ADAM7 : ([[0, 0, 1, 1]] as const);
  const bytes: number[] = [];
  for (const [x0, y0, dx, dy] of passes) {
    let above: number[] = [];
    for (let y = y0; y < height; y += dy) {
      const values: number[] = [];
      for (let x = x0; x < width; x += dx) values.push(...samples(x, y));
      if (values.length === 0) continue;
      const row = pack(values, depth);
      bytes.push(filter, ...filterRow(row, above, filter, step));
      above = row;
    }
  }
  return Buffer.from(bytes);
}

export function encodePng(spec: PngSpec): Buffer {
  const { width, height, colourType, palette, transparency } = spec;
  return Buffer.concat([
    SIGNATURE,
    header(width, height, spec.depth ?? 8, colourType, spec.interlace ? 1 : 0),
    ...(palette ? [chunk("PLTE", palette)] : []),
    ...(transparency ? [chunk("tRNS", transparency)] : []),
    chunk("IDAT", deflateSync(rawPixels(spec))),
    chunk("IEND", []),
  ]);
}

/** A solid RGBA image. */
export const solid = (
  rgba: [number, number, number, number],
  width = 4,
  height = 3,
): Buffer => encodePng({ width, height, colourType: 6, samples: () => rgba });
