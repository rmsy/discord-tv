// `GET /channels`: every channel a friend can watch (C1), each with what is
// on now and next from the free guide (C2), and its logo (D33). The list is
// the registry's, as it is in `runtime.state.channels`; what is on comes from
// `core/guide.ts`, and the logos from the guide module.
// Nothing about tuners or viewers is sent here: viewers and which channels
// can be watched are pushed on `/events`.
import type { ChannelsResponse } from "@discord-tv/shared";
import { nowAndNext } from "../core";
import type { RouteFactory } from "./app";

/** `GET /channels`. Answers `ChannelsResponse`. */
export const createChannelsRoute: RouteFactory =
  ({ runtime }) =>
  (c) => {
    const { channels, guide } = runtime.state;
    const now = runtime.clock.now();
    return c.json<ChannelsResponse>(
      {
        // Only the contract's fields: the registry also keeps the codec.
        channels: channels.map(({ number, name }) => ({
          number,
          name,
          logo: guide?.logos?.[number] ?? null,
          ...nowAndNext(guide, number, now),
        })),
      },
      200,
      { "Cache-Control": "no-store" },
    );
  };
