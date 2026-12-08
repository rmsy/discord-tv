/**
 * Writes closed captions into an MPEG-2 video elementary stream.
 *
 * ffmpeg cannot put captions onto frames that never had any, so the sample
 * generator encodes the picture, runs it through here, and hands it back to
 * ffmpeg, which then carries the captions like any broadcast's. The captions
 * are CEA-608 on channel CC1, in the ATSC A/53 user data that follows each
 * picture header: what a station sends, at its smallest.
 */

const START_CODE = Buffer.from([0, 0, 1]);
const PICTURE = 0x00;
const FIRST_SLICE = 0x01;
const LAST_SLICE = 0xaf;

/** A caption line starts on every 30th frame, about once a second. */
export const FRAMES_PER_CAPTION = 30;

/** A CEA-608 row is 32 characters wide. */
const ROW_WIDTH = 32;

const ROLL_UP_2_ROWS = [0x14, 0x25];
const CARRIAGE_RETURN = [0x14, 0x2d];
const BOTTOM_ROW = [0x14, 0x70];
const NOTHING = [0x00, 0x00];

/** CEA-608 bytes are seven bits with odd parity in the eighth. */
function withOddParity(byte: number): number {
  let ones = 0;
  for (let bit = 0; bit < 7; bit++) ones += (byte >> bit) & 1;
  return ones % 2 === 1 ? byte : byte | 0x80;
}

/** The byte pairs, one per frame, that roll the last line up and type `text`. */
function pairsFor(text: string): number[][] {
  if (!/^[A-Z0-9 ]*$/.test(text) || text.length > ROW_WIDTH) {
    throw new Error(
      `A caption line is up to ${ROW_WIDTH} capitals, digits and spaces: "${text}"`,
    );
  }
  // Control codes are sent twice, as stations do; a decoder ignores the repeat.
  const pairs = [
    ROLL_UP_2_ROWS,
    ROLL_UP_2_ROWS,
    CARRIAGE_RETURN,
    CARRIAGE_RETURN,
    BOTTOM_ROW,
    BOTTOM_ROW,
  ];
  const padded = text.length % 2 === 0 ? text : `${text} `;
  for (let i = 0; i < padded.length; i += 2) {
    pairs.push([padded.charCodeAt(i), padded.charCodeAt(i + 1)]);
  }
  return pairs;
}

/** One picture's A/53 user data: a field 1 pair, and an empty field 2 pair. */
function userData([first = 0, second = 0]: number[]): Buffer {
  return Buffer.from([
    ...[0x00, 0x00, 0x01, 0xb2], // user_data_start_code
    ...[0x47, 0x41, 0x39, 0x34], // "GA94"
    0x03, // cc_data follows
    0xc2, // process the captions; two pairs
    0xff,
    ...[0xfc, withOddParity(first), withOddParity(second)], // field 1
    ...[0xfd, 0x80, 0x80], // field 2
    0xff,
  ]);
}

/**
 * Returns `video` with captions added. `lineFor(n)` is the text of the nth
 * line. The stream must have no B-frames, so that pictures are stored in the
 * order they are shown.
 */
export function addCaptions(
  video: Buffer,
  lineFor: (index: number) => string,
): Buffer {
  const parts: Buffer[] = [];
  let copied = 0;
  let frame = 0;
  let inPictureHeader = false;
  let pairs: number[][] = [];

  for (
    let at = video.indexOf(START_CODE);
    at !== -1 && at + 3 < video.length;
    at = video.indexOf(START_CODE, at + 3)
  ) {
    const code = video.readUInt8(at + 3);
    if (code === PICTURE) {
      inPictureHeader = true;
    } else if (inPictureHeader && code >= FIRST_SLICE && code <= LAST_SLICE) {
      // User data belongs after the picture's headers and before its slices.
      if (frame % FRAMES_PER_CAPTION === 0) {
        pairs = pairsFor(lineFor(frame / FRAMES_PER_CAPTION));
      }
      parts.push(
        video.subarray(copied, at),
        userData(pairs.shift() ?? NOTHING),
      );
      copied = at;
      frame++;
      inPictureHeader = false;
    }
  }
  parts.push(video.subarray(copied));
  return Buffer.concat(parts);
}
