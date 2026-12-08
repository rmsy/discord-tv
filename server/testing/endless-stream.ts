/**
 * Plays a sample transport stream over and over as one unbroken stream, at the
 * speed a tuner would send it.
 *
 * A tuner's stream never ends and its timestamps never go back, so each time
 * round the sample's timestamps are moved on by the sample's length and its
 * continuity counters carry on from where the last round left them.
 */

export const PACKET_BYTES = 188;
const SYNC_BYTE = 0x47;
/** MPEG timestamps are 33 bits of 90 kHz ticks. */
const TICKS_PER_MS = 90;
const TIMESTAMP_WRAP = 2 ** 33;

/** Where the parts of one transport stream packet are. */
interface PacketParts {
  pid: number;
  hasPayload: boolean;
  /** Offset of the program clock reference, if the packet carries one. */
  clock?: number;
  /** Offsets of the PES timestamps, if a PES packet starts here. */
  pts?: number;
  dts?: number;
}

function parsePacket(bytes: Buffer, at: number): PacketParts {
  if (bytes.readUInt8(at) !== SYNC_BYTE) {
    throw new Error(`Not a transport stream: no sync byte at ${at}`);
  }
  const startsUnit = (bytes.readUInt8(at + 1) & 0x40) !== 0;
  const pid = bytes.readUInt16BE(at + 1) & 0x1fff;
  const control = bytes.readUInt8(at + 3);
  const hasPayload = (control & 0x10) !== 0;
  const parts: PacketParts = { pid, hasPayload };

  let payload = at + 4;
  if ((control & 0x20) !== 0) {
    const adaptationLength = bytes.readUInt8(at + 4);
    if (adaptationLength > 0 && (bytes.readUInt8(at + 5) & 0x10) !== 0) {
      parts.clock = at + 6;
    }
    payload += 1 + adaptationLength;
  }

  // A PES packet opens with 00 00 01. The tables never do.
  const header = payload + 9;
  if (
    startsUnit &&
    hasPayload &&
    header + 10 <= at + PACKET_BYTES &&
    bytes.readUIntBE(payload, 3) === 1
  ) {
    const flags = bytes.readUInt8(payload + 7);
    if ((flags & 0x80) !== 0) parts.pts = header;
    if ((flags & 0x40) !== 0) parts.dts = header + 5;
  }
  return parts;
}

/** Reads the 33 bits spread over the five bytes of a PES timestamp. */
function readTimestamp(bytes: Buffer, at: number): number {
  return (
    ((bytes.readUInt8(at) >> 1) & 0x07) * 2 ** 30 +
    (bytes.readUInt8(at + 1) << 22) +
    ((bytes.readUInt8(at + 2) >> 1) << 15) +
    (bytes.readUInt8(at + 3) << 7) +
    (bytes.readUInt8(at + 4) >> 1)
  );
}

function writeTimestamp(bytes: Buffer, at: number, ticks: number): void {
  const high = Math.floor(ticks / 2 ** 30);
  const low = ticks % 2 ** 30;
  bytes.writeUInt8((bytes.readUInt8(at) & 0xf1) | (high << 1), at);
  bytes.writeUInt8(low >> 22, at + 1);
  bytes.writeUInt8(
    (bytes.readUInt8(at + 2) & 0x01) | (((low >> 15) & 0x7f) << 1),
    at + 2,
  );
  bytes.writeUInt8((low >> 7) & 0xff, at + 3);
  bytes.writeUInt8(
    (bytes.readUInt8(at + 4) & 0x01) | ((low & 0x7f) << 1),
    at + 4,
  );
}

/** Reads the 33 bit base of a program clock reference. */
function readClock(bytes: Buffer, at: number): number {
  return bytes.readUInt32BE(at) * 2 + (bytes.readUInt8(at + 4) >> 7);
}

function writeClock(bytes: Buffer, at: number, ticks: number): void {
  bytes.writeUInt32BE(Math.floor(ticks / 2), at);
  bytes.writeUInt8(
    (bytes.readUInt8(at + 4) & 0x7f) | ((ticks % 2) << 7),
    at + 4,
  );
}

export class EndlessStream {
  readonly #sample: Buffer;
  readonly #ticks: number;
  /** How many packets with a payload each PID has in one round. */
  readonly #payloads = new Map<number, number>();
  /** The byte offset and time, in ticks from the start, of every clock. */
  readonly #clocks: { at: number; ticks: number }[] = [];

  /** `ticks` is the sample's exact length in 90 kHz ticks. */
  constructor(sample: Buffer, ticks: number) {
    if (sample.length === 0 || sample.length % PACKET_BYTES !== 0) {
      throw new Error("Not a transport stream: not a whole number of packets");
    }
    this.#sample = sample;
    this.#ticks = ticks;

    let firstClock: number | undefined;
    for (let at = 0; at < sample.length; at += PACKET_BYTES) {
      const { pid, hasPayload, clock } = parsePacket(sample, at);
      if (hasPayload) {
        this.#payloads.set(pid, (this.#payloads.get(pid) ?? 0) + 1);
      }
      if (clock !== undefined) {
        firstClock ??= readClock(sample, clock);
        this.#clocks.push({
          at,
          ticks: readClock(sample, clock) - firstClock,
        });
      }
    }
    if (this.#clocks.length === 0) {
      throw new Error("Not a transport stream: no program clock");
    }
  }

  /** The length of everything sent `ms` after the stream started. */
  bytesBy(ms: number): number {
    const ticks = ms * TICKS_PER_MS;
    const round = Math.floor(ticks / this.#ticks);
    const within = ticks - round * this.#ticks;
    // Up to the last clock that is due. A round's tail goes out with its end.
    let due = 0;
    for (const clock of this.#clocks) {
      if (clock.ticks > within) break;
      due = clock.at;
    }
    return round * this.#sample.length + due;
  }

  /** The bytes from `from` up to `to`, both offsets into the endless stream. */
  read(from: number, to: number): Buffer {
    const out = Buffer.allocUnsafe(to - from);
    for (let position = from; position < to;) {
      const round = Math.floor(position / this.#sample.length);
      const start = position - round * this.#sample.length;
      const end = Math.min(this.#sample.length, start + (to - position));
      const copied = this.#sample.copy(out, position - from, start, end);
      // Offsets come from bytesBy, so every copy is whole packets.
      this.#moveOn(
        out.subarray(position - from, position - from + copied),
        round,
      );
      position += copied;
    }
    return out;
  }

  /** Rewrites packets copied from the sample to belong to a later round. */
  #moveOn(packets: Buffer, round: number): void {
    if (round === 0) return;
    const shift = (round * this.#ticks) % TIMESTAMP_WRAP;
    const moved = (ticks: number) => (ticks + shift) % TIMESTAMP_WRAP;

    for (let at = 0; at < packets.length; at += PACKET_BYTES) {
      const { pid, hasPayload, clock, pts, dts } = parsePacket(packets, at);
      if (hasPayload) {
        const counter = packets.readUInt8(at + 3);
        const ahead = round * (this.#payloads.get(pid) ?? 0);
        packets.writeUInt8(
          (counter & 0xf0) | ((counter + ahead) & 0x0f),
          at + 3,
        );
      }
      if (clock !== undefined) {
        writeClock(packets, clock, moved(readClock(packets, clock)));
      }
      for (const stamp of [pts, dts]) {
        if (stamp !== undefined) {
          writeTimestamp(packets, stamp, moved(readTimestamp(packets, stamp)));
        }
      }
    }
  }
}
