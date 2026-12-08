// Which audio tracks a channel carries, read from the first bytes of its
// stream. ffmpeg has to be told the exact number before it starts, and the
// stream's program map table is the only place most descriptive tracks are
// marked (docs/findings/audio.md). No I/O here: bytes in, tracks out.

/** One audio track, as the station declares it. */
export interface AudioTrack {
  /**
   * Its ISO 639 code as broadcast, such as "eng". Null when the station
   * names no language for it, or more than one.
   */
  language: string | null;
  /** Audio description, for viewers who cannot see the picture. */
  descriptive: boolean;
}

const PACKET_BYTES = 188;
const SYNC_BYTE = 0x47;
/** The packets that say where the program map table is. */
const PROGRAM_ASSOCIATION_PID = 0;
const PROGRAM_ASSOCIATION_TABLE = 0x00;
const PROGRAM_MAP_TABLE = 0x02;
/** A section's last four bytes are its checksum. */
const CHECKSUM_BYTES = 4;

/**
 * The stream types ffmpeg takes as audio, in the order it will number them.
 * On the 63 channels ticket 3 read, this count, order and each language
 * matched ffprobe's on every one, and every track was AC-3.
 */
const AUDIO_STREAM_TYPES = new Set([
  0x03, // MPEG-1 audio
  0x04, // MPEG-2 audio
  0x0f, // AAC
  0x11, // AAC, LATM
  0x81, // AC-3
  0x87, // E-AC-3
]);

const LANGUAGE_DESCRIPTOR = 0x0a;
/** In a language descriptor: commentary for the visually impaired. */
const AUDIO_TYPE_DESCRIPTIVE = 3;
const AC3_DESCRIPTOR = 0x81;
/** In an AC-3 descriptor: a service for the visually impaired. */
const AC3_SERVICE_DESCRIPTIVE = 2;

/** Past the end reads as zero. Every loop here is bounded by a length. */
const byte = (bytes: Uint8Array, index: number): number => bytes[index] ?? 0;

/** The low `bits` of two bytes: a 12 bit length or a 13 bit packet id. */
const field = (bytes: Uint8Array, index: number, bits: number): number =>
  ((byte(bytes, index) << 8) | byte(bytes, index + 1)) & ((1 << bits) - 1);

const CHECKSUM_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index << 24;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1;
  }
  return value >>> 0;
});

/**
 * The checksum of a table section (CRC-32/MPEG-2). Over a whole section,
 * its own checksum included, it is zero.
 */
export function sectionChecksum(section: Uint8Array): number {
  let value = 0xffffffff;
  for (const next of section) {
    value =
      ((value << 8) ^ (CHECKSUM_TABLE[((value >>> 24) ^ next) & 0xff] ?? 0)) >>>
      0;
  }
  return value;
}

/**
 * Puts the sections of one table back together from its packets. Every tune
 * starts with damaged packets, so a section whose checksum is wrong is
 * dropped and the table's next copy is read instead.
 */
function createSectionReader(): (
  payload: Uint8Array,
  startsSection: boolean,
) => Uint8Array[] {
  /** The start of a section whose end is in a later packet. */
  let unfinished: Uint8Array | null = null;

  /** Takes every whole section off the front and keeps what is left. */
  const take = (bytes: Uint8Array, whole: Uint8Array[]): void => {
    let rest = bytes;
    unfinished = null;
    // 0xff where a section would start is padding to the packet's end.
    while (rest.length > 0 && byte(rest, 0) !== 0xff) {
      const length = 3 + field(rest, 1, 12);
      if (rest.length < length) {
        unfinished = rest;
        return;
      }
      const section = rest.subarray(0, length);
      if (sectionChecksum(section) === 0) whole.push(section);
      rest = rest.subarray(length);
    }
  };

  return (payload, startsSection) => {
    const whole: Uint8Array[] = [];
    if (!startsSection) {
      if (unfinished) take(Buffer.concat([unfinished, payload]), whole);
      return whole;
    }
    // The first byte says where the new section starts. What lies before it
    // is the end of the one before.
    const starts = 1 + byte(payload, 0);
    if (unfinished) {
      take(Buffer.concat([unfinished, payload.subarray(1, starts)]), whole);
    }
    take(payload.subarray(starts), whole);
    return whole;
  };
}

/** Each descriptor in a run of them: its tag and its contents. */
function* descriptors(bytes: Uint8Array): Generator<[number, Uint8Array]> {
  let at = 0;
  while (at + 2 <= bytes.length) {
    const length = byte(bytes, at + 1);
    yield [byte(bytes, at), bytes.subarray(at + 2, at + 2 + length)];
    at += 2 + length;
  }
}

/**
 * One track, from the descriptors the table gives it. "Descriptive" is
 * marked in two places and stations use one or the other: the language
 * descriptor's audio type, which ffmpeg reads, and the AC-3 descriptor's
 * service, which it does not. The language is the language descriptor's,
 * which is the one ffmpeg reports.
 */
function trackOf(described: Uint8Array): AudioTrack {
  const languages = new Set<string>();
  let descriptive = false;
  for (const [tag, contents] of descriptors(described)) {
    if (tag === LANGUAGE_DESCRIPTOR) {
      // Four bytes for each language: its code, then what the track is for.
      for (let at = 0; at + 4 <= contents.length; at += 4) {
        languages.add(
          Buffer.from(contents.subarray(at, at + 3))
            .toString("latin1")
            .toLowerCase(),
        );
        descriptive ||= byte(contents, at + 3) === AUDIO_TYPE_DESCRIPTIVE;
      }
    } else if (tag === AC3_DESCRIPTOR) {
      descriptive ||= byte(contents, 2) >> 5 === AC3_SERVICE_DESCRIPTIVE;
    }
  }
  const [language] = languages;
  return {
    language: languages.size === 1 && language ? language : null,
    descriptive,
  };
}

/** The audio tracks a program map section lists, in the stream's order. */
function audioTracksOf(section: Uint8Array): AudioTrack[] {
  const tracks: AudioTrack[] = [];
  const end = section.length - CHECKSUM_BYTES;
  // The program's own descriptors come first, then one entry per stream.
  let at = 12 + field(section, 10, 12);
  while (at + 5 <= end) {
    const described = at + 5 + field(section, at + 3, 12);
    if (AUDIO_STREAM_TYPES.has(byte(section, at))) {
      tracks.push(trackOf(section.subarray(at + 5, Math.min(described, end))));
    }
    at = described;
  }
  return tracks;
}

/** A section that is in force now, not one announced for later. */
const inForce = (section: Uint8Array): boolean => (byte(section, 5) & 1) === 1;

export interface AudioTrackReader {
  /**
   * Takes the stream's next bytes, in order from its very first. Gives the
   * channel's audio tracks once its program map table has gone by, and null
   * until then. A channel with no audio gives an empty list.
   */
  push: (chunk: Uint8Array) => AudioTrack[] | null;
}

/**
 * Reads a transport stream from its first byte, as the device sends it:
 * whole 188 byte packets. It follows the program association table to the
 * stream's one program, and reads that program's map.
 */
export function createAudioTrackReader(): AudioTrackReader {
  /** The end of the last chunk, when it stopped inside a packet. */
  let cut: Uint8Array | null = null;
  const association = createSectionReader();
  /** The stream's one program, once the association table has named it. */
  let program: { number: number; mapPid: number } | null = null;
  const map = createSectionReader();

  const readAssociation = (section: Uint8Array): void => {
    if (byte(section, 0) !== PROGRAM_ASSOCIATION_TABLE || !inForce(section)) {
      return;
    }
    const end = section.length - CHECKSUM_BYTES;
    for (let at = 8; at + 4 <= end; at += 4) {
      const number = field(section, at, 16);
      // Program 0 is the network's own table, not a program.
      if (number === 0) continue;
      program ??= { number, mapPid: field(section, at + 2, 13) };
      return;
    }
  };

  const readPacket = (packet: Uint8Array): AudioTrack[] | null => {
    // The second byte's top bit is set on a packet received damaged.
    if (byte(packet, 0) !== SYNC_BYTE || byte(packet, 1) & 0x80) return null;
    const pid = field(packet, 1, 13);
    if (pid !== PROGRAM_ASSOCIATION_PID && pid !== program?.mapPid) return null;
    // Two bits say what follows the header: an adaptation field, a payload.
    const follows = byte(packet, 3) >> 4;
    const payloadAt = follows & 2 ? 5 + byte(packet, 4) : 4;
    if (!(follows & 1) || payloadAt >= PACKET_BYTES) return null;
    const payload = packet.subarray(payloadAt);
    const startsSection = (byte(packet, 1) & 0x40) !== 0;

    if (pid === PROGRAM_ASSOCIATION_PID) {
      association(payload, startsSection).forEach(readAssociation);
      return null;
    }
    for (const section of map(payload, startsSection)) {
      if (
        byte(section, 0) === PROGRAM_MAP_TABLE &&
        inForce(section) &&
        field(section, 3, 16) === program?.number &&
        section.length >= 12 + CHECKSUM_BYTES
      ) {
        return audioTracksOf(section);
      }
    }
    return null;
  };

  return {
    push(chunk) {
      const bytes = cut ? Buffer.concat([cut, chunk]) : chunk;
      let at = 0;
      for (; at + PACKET_BYTES <= bytes.length; at += PACKET_BYTES) {
        const tracks = readPacket(bytes.subarray(at, at + PACKET_BYTES));
        if (tracks) return tracks;
      }
      cut = at < bytes.length ? bytes.subarray(at) : null;
      return null;
    },
  };
}
