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

/** The XMLTV guide the fake device sends, as the home server downloads it. */
export async function deviceGuide(harness: Harness): Promise<string> {
  const discover = `${harness.device.url}/discover.json`;
  const found = await fetch(discover);
  if (!found.ok) throw new Error(`${discover} answered ${found.status}`);
  const { DeviceAuth } = (await found.json()) as { DeviceAuth: string };
  const answer = await fetch(
    `${harness.device.guideUrl}?DeviceAuth=${encodeURIComponent(DeviceAuth)}`,
  );
  if (!answer.ok) throw new Error(`The guide answered ${answer.status}`);
  return answer.text();
}

/**
 * The channels the home server lists that the fake device's guide does not
 * name, in the home server's order. They have nothing on and no logo.
 */
export async function channelsOutOfGuide(harness: Harness): Promise<Channel[]> {
  const named = new Set(
    [...(await deviceGuide(harness)).matchAll(/<lcn>([^<]+)<\/lcn>/g)].map(
      ([, number = ""]) => number.trim(),
    ),
  );
  return harness.channels.filter(({ number }) => !named.has(number));
}
