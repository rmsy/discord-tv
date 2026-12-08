import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import { ensureSamples } from "../testing";
import { PACKET_BYTES } from "../testing/endless-stream";
import {
  createAudioTrackReader,
  sectionChecksum,
  type AudioTrack,
} from "./program-map";

// A transport stream made by hand, so that a test can declare what no sample
// carries: a descriptive track, a track with no language, a damaged table.

const PROGRAM = 3;
const MAP_PID = 0x30;

const MPEG2_VIDEO = 0x02;
const AC3 = 0x81;
const SCTE35 = 0x86;

/** A whole table section: its header, its body and its checksum. */
function section(
  tableId: number,
  program: number,
  body: number[],
  { inForce = true } = {},
): Buffer {
  const length = 5 + body.length + 4;
  const bytes = Buffer.from([
    tableId,
    0xb0 | (length >> 8),
    length & 0xff,
    program >> 8,
    program & 0xff,
    0xc0 | (inForce ? 1 : 0),
    ...[0, 0],
    ...body,
    ...[0, 0, 0, 0],
  ]);
  bytes.writeUInt32BE(sectionChecksum(bytes.subarray(0, -4)), bytes.length - 4);
  return bytes;
}

const pid = (value: number): number[] => [0xe0 | (value >> 8), value & 0xff];

/** A language descriptor: each code, and what its track is for. */
const language = (
  ...entries: [code: string, audioType?: number][]
): number[] => [
  0x0a,
  entries.length * 4,
  ...entries.flatMap(([code, audioType = 0]) => [
    ...Buffer.from(code, "latin1"),
    audioType,
  ]),
];

/** An AC-3 descriptor. Service 0 is the main sound, 2 is descriptive. */
const ac3Service = (service: number): number[] => [
  0x81,
  3,
  0x08,
  0x28,
  (service << 5) | (2 << 1) | 1,
];

const stream = (
  type: number,
  at: number,
  described: number[] = [],
): number[] => [
  type,
  ...pid(at),
  0xf0 | (described.length >> 8),
  described.length & 0xff,
  ...described,
];

/** The program's map: where its clock is, then each of its streams. */
const programMap = (
  streams: number[][],
  options?: { program?: number; inForce?: boolean },
): Buffer =>
  section(
    0x02,
    options?.program ?? PROGRAM,
    [...pid(0x31), 0xf0, 0, ...streams.flat()],
    options,
  );

/** A section as the packets that carry it, padded to whole packets. */
function packets(at: number, bytes: Buffer): Buffer {
  const out: Buffer[] = [];
  // The first packet's payload opens with where the section starts: at once.
  let rest = Buffer.concat([Buffer.from([0]), bytes]);
  for (let count = 0; rest.length > 0; count += 1) {
    const packet = Buffer.alloc(PACKET_BYTES, 0xff);
    packet.set([
      0x47,
      (count === 0 ? 0x40 : 0) | (at >> 8),
      at & 0xff,
      0x10 | (count & 0xf),
    ]);
    rest.copy(packet, 4, 0, PACKET_BYTES - 4);
    rest = rest.subarray(PACKET_BYTES - 4);
    out.push(packet);
  }
  return Buffer.concat(out);
}

/** One entry of the association table: a program, and where its map is. */
const PROGRAM_ENTRY = [PROGRAM >> 8, PROGRAM & 0xff, ...pid(MAP_PID)];

/** The packets of the table that says where the program's map is. */
const ASSOCIATION = packets(0, section(0x00, 1, PROGRAM_ENTRY));

/** A packet of picture, which says nothing about the tracks. */
const picture = (): Buffer => {
  const packet = Buffer.alloc(PACKET_BYTES, 0x55);
  packet.set([0x47, 0x00, 0x31, 0x10]);
  return packet;
};

/** A stream that opens the way a tune does: its tables, then the picture. */
const streamOf = (map: Buffer): Buffer =>
  Buffer.concat([
    picture(),
    ASSOCIATION,
    picture(),
    packets(MAP_PID, map),
    picture(),
  ]);

const track = (language: string | null, descriptive = false): AudioTrack => ({
  language,
  descriptive,
});

const read = (bytes: Uint8Array): AudioTrack[] | null =>
  createAudioTrackReader().push(bytes);

const tracksOf = (streams: number[][]): AudioTrack[] | null =>
  read(streamOf(programMap(streams)));

describe("the tracks a program map declares", () => {
  test("every track, in the stream's order, and nothing that is not sound", () => {
    expect(
      tracksOf([
        stream(MPEG2_VIDEO, 0x31),
        stream(AC3, 0x34, language(["eng"])),
        stream(SCTE35, 0x40),
        stream(AC3, 0x35, language(["spa"])),
        stream(0x1b, 0x41),
        stream(0x0f, 0x36, language(["FRA"])),
      ]),
    ).toEqual([track("eng"), track("spa"), track("fra")]);
  });

  test("a track the AC-3 descriptor marks as descriptive, which ffmpeg does not see", () => {
    // As 13.1 declares its three tracks.
    expect(
      tracksOf([
        stream(MPEG2_VIDEO, 0x31),
        stream(AC3, 0x34, [...ac3Service(0), ...language(["eng"])]),
        stream(AC3, 0x35, [...ac3Service(0), ...language(["spa"])]),
        stream(AC3, 0x36, [...ac3Service(2), ...language(["eng"])]),
      ]),
    ).toEqual([track("eng"), track("spa"), track("eng", true)]);
  });

  test("a track the language descriptor marks as descriptive", () => {
    // As 33.1 declares its second track.
    expect(
      tracksOf([
        stream(AC3, 0x34, [...ac3Service(0), ...language(["eng"])]),
        stream(AC3, 0x35, [...ac3Service(0), ...language(["spa", 3])]),
      ]),
    ).toEqual([track("eng"), track("spa", true)]);
  });

  test("other AC-3 services and audio types are not descriptive", () => {
    expect(
      tracksOf([
        stream(AC3, 0x34, [...ac3Service(3), ...language(["eng", 2])]),
        stream(AC3, 0x35, [...ac3Service(5), ...language(["eng", 1])]),
      ]),
    ).toEqual([track("eng"), track("eng")]);
  });

  test("a track with no language, or with more than one, has none", () => {
    expect(
      tracksOf([
        stream(AC3, 0x34, ac3Service(0)),
        stream(AC3, 0x35),
        stream(AC3, 0x36, language(["eng"], ["spa"])),
        stream(AC3, 0x37, language(["eng"], ["eng"])),
      ]),
    ).toEqual([track(null), track(null), track(null), track("eng")]);
  });

  test("a channel with no sound has no tracks, which is not the same as not knowing yet", () => {
    expect(tracksOf([stream(MPEG2_VIDEO, 0x31)])).toEqual([]);
  });

  test("a table longer than one packet", () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      stream(AC3, 0x40 + index, [...ac3Service(0), ...language(["eng"])]),
    );
    const map = programMap(many);
    expect(map.length).toBeGreaterThan(2 * PACKET_BYTES);
    expect(read(streamOf(map))).toHaveLength(30);
  });
});

describe("reading a stream as it arrives", () => {
  const map = programMap([
    stream(MPEG2_VIDEO, 0x31),
    stream(AC3, 0x34, language(["eng"])),
    stream(AC3, 0x35, language(["spa"])),
  ]);
  const expected = [track("eng"), track("spa")];

  test.each([1, 7, 187, 188, 189, 1000])(
    "chunks of %d bytes give the same tracks, as soon as the table has gone by",
    (size) => {
      const bytes = streamOf(map);
      const reader = createAudioTrackReader();
      const answers: (AudioTrack[] | null)[] = [];
      for (let at = 0; at < bytes.length && !answers.at(-1); at += size) {
        answers.push(reader.push(bytes.subarray(at, at + size)));
      }
      expect(answers.at(-1)).toEqual(expected);
      expect(answers.slice(0, -1).every((answer) => answer === null)).toBe(
        true,
      );
    },
  );

  test("nothing is known until both tables have gone by", () => {
    expect(read(Buffer.concat([picture(), ASSOCIATION]))).toBeNull();
    // The map alone: nothing has said which packets carry it.
    expect(read(Buffer.concat([picture(), packets(MAP_PID, map)]))).toBeNull();
    expect(read(Buffer.alloc(0))).toBeNull();
  });

  test("a damaged table is passed over for its next copy", () => {
    const damaged = Buffer.from(packets(MAP_PID, map));
    // One bit of the second track's stream type, which would then read as
    // no audio. It follows the packet's header, the section's 12 bytes
    // before its streams, the picture's entry and the first track's.
    const secondTrack = 4 + 1 + 12 + 5 + 11;
    expect(damaged.readUInt8(secondTrack)).toBe(AC3);
    damaged.writeUInt8(AC3 ^ 0x01, secondTrack);
    expect(read(Buffer.concat([ASSOCIATION, damaged]))).toBeNull();
    expect(
      read(
        Buffer.concat([ASSOCIATION, damaged, picture(), packets(MAP_PID, map)]),
      ),
    ).toEqual(expected);
  });

  test("a packet the tuner marks as damaged is passed over", () => {
    const marked = Buffer.from(packets(MAP_PID, map));
    marked.writeUInt8(marked.readUInt8(1) | 0x80, 1);
    expect(read(Buffer.concat([ASSOCIATION, marked]))).toBeNull();
  });

  test("a table announced for later is passed over", () => {
    const later = programMap([stream(AC3, 0x34)], { inForce: false });
    expect(
      read(
        Buffer.concat([
          ASSOCIATION,
          packets(MAP_PID, later),
          packets(MAP_PID, map),
        ]),
      ),
    ).toEqual(expected);
  });

  test("another program's map on the same packets is passed over", () => {
    const other = programMap([stream(AC3, 0x34)], { program: PROGRAM + 1 });
    expect(
      read(
        Buffer.concat([
          ASSOCIATION,
          packets(MAP_PID, other),
          packets(MAP_PID, map),
        ]),
      ),
    ).toEqual(expected);
  });

  test("the network's own entry in the association table is not the program", () => {
    const withNetwork = section(0x00, 1, [
      ...[0, 0, ...pid(0x10)],
      ...PROGRAM_ENTRY,
    ]);
    expect(
      read(Buffer.concat([packets(0, withNetwork), packets(MAP_PID, map)])),
    ).toEqual(expected);
  });
});

test("the checksum is the one transport streams use", () => {
  // The standard check value of CRC-32/MPEG-2.
  expect(sectionChecksum(Buffer.from("123456789"))).toBe(0x0376e6e7);
});

describe("the sample streams, whose tables ffmpeg wrote", () => {
  test("their tracks are in the first 50 KB", async () => {
    const samples = await ensureSamples();
    const first = async (path: string) =>
      read((await readFile(path)).subarray(0, 50_000));
    expect(await first(samples.mpeg2)).toEqual([track("eng"), track("spa")]);
    expect(await first(samples.h264)).toEqual([track("eng")]);
  }, 120_000);
});
