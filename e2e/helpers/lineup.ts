// Which channels carry what, as the fake device's lineup says. Its MPEG-2
// channels have captions on CC1 and two audio tracks, English and Spanish;
// its H.264 channels one audio track and no captions
// (server/testing/README.md).
import type { Channel, Harness } from "./harness";

/**
 * The channels the home server lists whose video is the given codec, such
 * as "MPEG2" or "H264", in the home server's order.
 */
export async function channelsByCodec(
  harness: Harness,
): Promise<(codec: string) => Channel[]> {
  const url = `${harness.device.url}/lineup.json`;
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  const lineup = (await answer.json()) as {
    GuideNumber: string;
    VideoCodec?: string;
  }[];
  const codecs = new Map(
    lineup.map(({ GuideNumber, VideoCodec }) => [GuideNumber, VideoCodec]),
  );
  return (codec) =>
    harness.channels.filter(({ number }) => codecs.get(number) === codec);
}
