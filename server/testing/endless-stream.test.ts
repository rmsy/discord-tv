import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EndlessStream } from "./endless-stream";
import { probe, type ProbedPacket } from "./probe";
import { ensureSamples, SAMPLE_TICKS } from "./samples";

const SAMPLE_MS = SAMPLE_TICKS / 90;
const PACKET_BYTES = 188;

let dir: string;
let paths: Record<"mpeg2" | "h264", string>;
let samples: Record<"mpeg2" | "h264", Buffer>;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "endless-stream-"));
  const { mpeg2, h264 } = await ensureSamples();
  paths = { mpeg2: mpeg2.path, h264: h264.path };
  samples = {
    mpeg2: await readFile(mpeg2.path),
    h264: await readFile(h264.path),
  };
}, 120_000);
afterAll(() => rm(dir, { recursive: true }));

/** Each stream's packets, in the order they are stored. */
function byStream(packets: ProbedPacket[]): ProbedPacket[][] {
  const streams: ProbedPacket[][] = [];
  for (const packet of packets) {
    (streams[packet.stream_index] ??= []).push(packet);
  }
  return streams;
}

describe.each(["mpeg2", "h264"] as const)("the %s sample, repeated", (name) => {
  test("reads to ffprobe as one unbroken stream", async () => {
    const sample = samples[name];
    const stream = new EndlessStream(sample, SAMPLE_TICKS);
    const path = join(dir, `${name}.ts`);
    await writeFile(path, stream.read(0, sample.length * 3));

    const once = byStream((await probe(paths[name])).packets);
    const thrice = byStream((await probe(path)).packets);

    expect(thrice).toHaveLength(once.length);
    thrice.forEach((packets, index) => {
      const round = once[index] ?? [];
      expect(packets).toHaveLength(round.length * 3);
      expect(packets.filter((packet) => packet.flags.includes("C"))).toEqual(
        [],
      );
      // Every packet is its first round's packet, one sample length later
      // each time round.
      packets.forEach((packet, at) => {
        const first = round[at % round.length];
        const later = Math.floor(at / round.length) * SAMPLE_TICKS;
        expect(packet.dts).toBe((first?.dts ?? NaN) + later);
        expect(packet.pts).toBe((first?.pts ?? NaN) + later);
      });
    });
  });

  test("keeps every continuity counter in step across the join", () => {
    const sample = samples[name];
    const stream = new EndlessStream(sample, SAMPLE_TICKS);
    const bytes = stream.read(0, sample.length * 3);

    const last = new Map<number, number>();
    const breaks: number[] = [];
    for (let at = 0; at < bytes.length; at += PACKET_BYTES) {
      const pid = bytes.readUInt16BE(at + 1) & 0x1fff;
      const control = bytes.readUInt8(at + 3);
      if ((control & 0x10) === 0) continue;
      const counter = control & 0x0f;
      const before = last.get(pid);
      if (before !== undefined && counter !== ((before + 1) & 0x0f)) {
        breaks.push(at);
      }
      last.set(pid, counter);
    }

    expect(breaks).toEqual([]);
  });

  test("reads the same bytes in pieces as in one go", () => {
    const sample = samples[name];
    const stream = new EndlessStream(sample, SAMPLE_TICKS);
    const from = sample.length - 10 * PACKET_BYTES;
    const to = sample.length + 10 * PACKET_BYTES;

    const pieces = Buffer.concat([
      stream.read(from, sample.length - 3 * PACKET_BYTES),
      stream.read(sample.length - 3 * PACKET_BYTES, to),
    ]);

    expect(pieces.equals(stream.read(from, to))).toBe(true);
    expect(stream.read(0, sample.length).equals(sample)).toBe(true);
  });

  test("sends at the speed the stream plays", () => {
    const sample = samples[name];
    const stream = new EndlessStream(sample, SAMPLE_TICKS);
    const perSecond = sample.length / (SAMPLE_MS / 1000);

    expect(stream.bytesBy(0)).toBeLessThan(perSecond / 10);
    for (const seconds of [1, 5, 20, 31]) {
      const sent = stream.bytesBy(seconds * 1000);
      expect(sent % PACKET_BYTES).toBe(0);
      expect(sent).toBeGreaterThan(perSecond * (seconds - 1));
      expect(sent).toBeLessThan(perSecond * (seconds + 1));
    }
    // One whole sample has gone by the time it has played once, and so on.
    expect(stream.bytesBy(SAMPLE_MS)).toBeGreaterThanOrEqual(sample.length);
    expect(stream.bytesBy(SAMPLE_MS * 2 + 1000) - sample.length * 2).toBe(
      stream.bytesBy(1000),
    );
  });
});

test("something that is not a transport stream is refused", () => {
  expect(() => new EndlessStream(Buffer.alloc(100), SAMPLE_TICKS)).toThrow(
    /whole number of packets/,
  );
  expect(() => new EndlessStream(Buffer.alloc(188), SAMPLE_TICKS)).toThrow(
    /sync byte/,
  );
});
