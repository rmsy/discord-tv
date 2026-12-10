// Just enough of a PNG reader to see what a channel logo looks like (D33),
// with node:zlib and nothing else. It reads every colour type, bit depth and
// interlace the PNG standard allows, and gives back plain 8-bit RGBA.
// Ancillary chunks other than `tRNS` (gamma, colour profiles) are ignored:
// the logos are measured as sRGB.
import { inflateSync } from "node:zlib";

export interface RgbaImage {
  width: number;
  height: number;
  /** Four bytes a pixel, red, green, blue and opacity, row by row. */
  pixels: Uint8Array;
}

/**
 * The most pixels a logo may have. The guide's are 360 by 270, about
 * 100,000. This keeps a small file that unpacks to something huge from
 * taking the server's memory, or its time: reading is synchronous.
 */
export const MAX_PIXELS = 1_000_000;

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Samples a pixel, and the bit depths allowed, for each colour type. */
const COLOUR_TYPES: Record<number, { samples: number; depths: number[] }> = {
  0: { samples: 1, depths: [1, 2, 4, 8, 16] }, // grey
  2: { samples: 3, depths: [8, 16] }, // RGB
  3: { samples: 1, depths: [1, 2, 4, 8] }, // palette
  4: { samples: 2, depths: [8, 16] }, // grey and opacity
  6: { samples: 4, depths: [8, 16] }, // RGB and opacity
};

/** Adam7: where each pass starts, and its step, across and down. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

interface Header {
  width: number;
  height: number;
  depth: number;
  colourType: number;
  samples: number;
  interlaced: boolean;
}

function fail(why: string): never {
  throw new Error(`not a PNG that can be read: ${why}`);
}

function readHeader(data: Uint8Array): Header {
  if (data.length !== 13) fail("IHDR is the wrong size");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  const [depth = 0, colourType = 0, compression, filter, interlace] =
    data.subarray(8);
  const type = COLOUR_TYPES[colourType];
  if (!type?.depths.includes(depth)) fail("unknown colour type or bit depth");
  if (compression !== 0 || filter !== 0 || (interlace ?? 2) > 1) {
    fail("unknown compression, filter or interlace method");
  }
  if (width === 0 || height === 0 || width * height > MAX_PIXELS) {
    fail(`${width} by ${height} pixels`);
  }
  return {
    width,
    height,
    depth,
    colourType,
    samples: type.samples,
    interlaced: interlace === 1,
  };
}

/** The bytes in one filtered row of `width` pixels, without its filter byte. */
const rowBytes = ({ samples, depth }: Header, width: number): number =>
  Math.ceil((width * samples * depth) / 8);

/**
 * The passes the pixels come in: the whole image, or those of Adam7's seven
 * that are not empty. `length` is a row's bytes without its filter byte, and
 * `size` the pass's bytes with them.
 */
function passesOf(header: Header) {
  const { width, height } = header;
  const steps = header.interlaced ? ADAM7 : ([[0, 0, 1, 1]] as const);
  return steps.flatMap(([x0, y0, dx, dy]) => {
    const across = Math.ceil((width - x0) / dx);
    const down = Math.ceil((height - y0) / dy);
    if (across <= 0 || down <= 0) return [];
    const length = rowBytes(header, across);
    return [
      {
        x0,
        y0,
        dx,
        dy,
        width: across,
        height: down,
        length,
        size: down * (length + 1),
      },
    ];
  });
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Undoes the filter on each row of one pass, in place. Rows lose their filter byte. */
function unfilter(
  data: Uint8Array,
  rows: number,
  length: number,
  step: number,
): Uint8Array[] {
  const out: Uint8Array[] = [];
  let previous: Uint8Array = new Uint8Array(length);
  for (let row = 0; row < rows; row++) {
    const start = row * (length + 1);
    const filter = data[start];
    const line = data.subarray(start + 1, start + 1 + length);
    for (let i = 0; i < length; i++) {
      const a = i >= step ? (line[i - step] ?? 0) : 0;
      const b = previous[i] ?? 0;
      const c = i >= step ? (previous[i - step] ?? 0) : 0;
      const x = line[i] ?? 0;
      switch (filter) {
        case 0:
          continue;
        case 1:
          line[i] = x + a;
          break;
        case 2:
          line[i] = x + b;
          break;
        case 3:
          line[i] = x + ((a + b) >> 1);
          break;
        case 4:
          line[i] = x + paeth(a, b, c);
          break;
        default:
          fail(`unknown filter ${filter}`);
      }
    }
    out.push(line);
    previous = line;
  }
  return out;
}

/** The `index`th sample of a row, of `depth` bits. */
function sample(line: Uint8Array, index: number, depth: number): number {
  if (depth === 8) return line[index] ?? 0;
  if (depth === 16)
    return ((line[2 * index] ?? 0) << 8) | (line[2 * index + 1] ?? 0);
  const bit = index * depth;
  const byte = line[bit >> 3] ?? 0;
  return (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

/**
 * Reads a PNG into 8-bit RGBA.
 *
 * @throws {Error} when the bytes are not a PNG this can read, are cut short,
 *   or have more than `MAX_PIXELS`.
 */
export function readPng(bytes: Uint8Array): RgbaImage {
  if (SIGNATURE.some((byte, i) => bytes[i] !== byte)) fail("no signature");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let header: Header | null = null;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const compressed: Uint8Array[] = [];
  let ended = false;
  for (let at = SIGNATURE.length; at + 8 <= bytes.length && !ended;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const start = at + 8;
    if (start + length + 4 > bytes.length) fail(`${type} is cut short`);
    const data = bytes.subarray(start, start + length);
    at = start + length + 4; // and the CRC, not checked: zlib checks the pixels.
    if (!header && type !== "IHDR") fail("IHDR is not first");
    switch (type) {
      case "IHDR":
        header = readHeader(data);
        break;
      case "PLTE":
        palette = data;
        break;
      case "tRNS":
        transparency = data;
        break;
      case "IDAT":
        compressed.push(data);
        break;
      case "IEND":
        ended = true;
        break;
    }
  }
  if (!header || !ended) fail("no IEND");
  if (header.colourType === 3 && !palette) fail("no palette");

  const passes = passesOf(header);
  const expected = passes.reduce((sum, { size }) => sum + size, 0);
  let raw: Uint8Array;
  try {
    raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected });
  } catch {
    fail("the pixels do not unpack");
  }
  if (raw.length !== expected) fail("the pixels are the wrong size");

  const { width, depth, colourType, samples } = header;
  const pixels = new Uint8Array(width * header.height * 4);
  const max = (1 << depth) - 1;
  const scale = (value: number): number =>
    depth === 16 ? value >> 8 : Math.round((value * 255) / max);
  const keyed = transparency
    ? new DataView(
        transparency.buffer,
        transparency.byteOffset,
        transparency.byteLength,
      )
    : null;
  /** True when a grey or RGB pixel has `tRNS`'s colour, and so is clear. */
  const isKey = (values: number[]): boolean =>
    keyed !== null &&
    keyed.byteLength >= values.length * 2 &&
    values.every((value, i) => keyed.getUint16(i * 2) === value);

  let offset = 0;
  const step = Math.max(1, (samples * depth) >> 3);
  for (const pass of passes) {
    const { length, size } = pass;
    const lines = unfilter(
      raw.subarray(offset, offset + size),
      pass.height,
      length,
      step,
    );
    offset += size;
    lines.forEach((line, row) => {
      for (let column = 0; column < pass.width; column++) {
        const x = pass.x0 + column * pass.dx;
        const y = pass.y0 + row * pass.dy;
        const s = (n: number): number =>
          sample(line, column * samples + n, depth);
        let rgba: [number, number, number, number];
        switch (colourType) {
          case 0: {
            const grey = s(0);
            const v = scale(grey);
            rgba = [v, v, v, isKey([grey]) ? 0 : 255];
            break;
          }
          case 2: {
            const rgb = [s(0), s(1), s(2)];
            const [r = 0, g = 0, b = 0] = rgb.map(scale);
            rgba = [r, g, b, isKey(rgb) ? 0 : 255];
            break;
          }
          case 3: {
            const index = s(0);
            if (!palette || index * 3 + 2 >= palette.length) {
              fail("a pixel is not in the palette");
            }
            rgba = [
              palette[index * 3] ?? 0,
              palette[index * 3 + 1] ?? 0,
              palette[index * 3 + 2] ?? 0,
              transparency?.[index] ?? 255,
            ];
            break;
          }
          case 4: {
            const v = scale(s(0));
            rgba = [v, v, v, scale(s(1))];
            break;
          }
          default:
            rgba = [scale(s(0)), scale(s(1)), scale(s(2)), scale(s(3))];
        }
        pixels.set(rgba, (y * width + x) * 4);
      }
    });
  }
  return { width, height: header.height, pixels };
}
