import { beforeAll, describe, expect, test } from "vitest";
import { addCaptions } from "./captions";
import { decodeCaptions, probe } from "./probe";
import { captionLine, ensureSamples, type Samples } from "./samples";

let samples: Samples;
beforeAll(async () => {
  samples = await ensureSamples();
}, 120_000);

describe("the MPEG-2 sample", () => {
  test("is interlaced MPEG-2 with captions and two AC-3 tracks", async () => {
    const { streams } = await probe(samples.mpeg2.path);

    expect(streams).toHaveLength(3);
    expect(streams[0]).toMatchObject({
      codec_name: "mpeg2video",
      field_order: "tt",
      closed_captions: 1,
      width: 704,
      height: 480,
      r_frame_rate: "30000/1001",
    });
    expect(streams[1]).toMatchObject({
      codec_name: "ac3",
      channels: 2,
      tags: { language: "eng" },
    });
    expect(streams[2]).toMatchObject({
      codec_name: "ac3",
      channels: 2,
      tags: { language: "spa" },
    });
  });

  test("is a whole number of pictures and of sound frames, so it repeats cleanly", async () => {
    const { streams } = await probe(samples.mpeg2.path);

    expect(streams.map((stream) => stream.nb_read_packets)).toEqual([
      "960",
      "1001",
      "1001",
    ]);
  });

  test("carries caption text that ffmpeg can read back", async () => {
    const captions = await decodeCaptions(samples.mpeg2.path);

    expect(captions).toContain(captionLine(0));
    expect(captions).toContain(captionLine(17));
    expect(captions).toContain(captionLine(30));
  });
});

describe("the H.264 sample", () => {
  test("is H.264 with one AC-3 track and no captions", async () => {
    const { streams } = await probe(samples.h264.path);

    expect(streams).toHaveLength(2);
    expect(streams[0]).toMatchObject({
      codec_name: "h264",
      closed_captions: 0,
      r_frame_rate: "30000/1001",
    });
    expect(streams[1]).toMatchObject({
      codec_name: "ac3",
      channels: 2,
      tags: { language: "eng" },
    });
    expect(streams.map((stream) => stream.nb_read_packets)).toEqual([
      "960",
      "1001",
    ]);
  });
});

test("a caption line that CEA-608 cannot carry is refused", () => {
  const onePicture = Buffer.from([0, 0, 1, 0x00, 0, 0, 1, 0x01]);

  expect(() => addCaptions(onePicture, () => "lowercase")).toThrow(
    /capitals, digits and spaces/,
  );
  expect(() => addCaptions(onePicture, () => "A".repeat(33))).toThrow();
});
