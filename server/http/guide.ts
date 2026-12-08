// `GET /guide?from=…&to=…`: the programmes of every channel a friend can
// watch, in the window the page asks for (C2, D29). The page picks the
// window, a day tab for example, so the server needs no time zone. The rows
// are those of `/channels`, in the same order.
import {
  errorStatus,
  guideQuerySchema,
  type ChannelNumber,
  type ErrorResponse,
  type GuideResponse,
} from "@discord-tv/shared";
import { guideEndsAt, guideWindow, type Guide } from "../core";
import type { RouteFactory } from "./app";

/**
 * The guide narrowed to the listed channels. The guide also has channels
 * that are hidden (D7), and where their data ends is not where any row does.
 */
const listedOnly = (
  guide: Guide,
  numbers: readonly ChannelNumber[],
): Guide => ({
  ...guide,
  programmes: Object.fromEntries(
    numbers.flatMap((number) =>
      Object.hasOwn(guide.programmes, number)
        ? [[number, guide.programmes[number] ?? []]]
        : [],
    ),
  ),
});

/** `GET /guide?from=…&to=…`. Answers `GuideResponse`. */
export const createGuideRoute: RouteFactory =
  ({ runtime }) =>
  (c) => {
    const asked = guideQuerySchema.safeParse(c.req.query());
    if (!asked.success) {
      return c.json<ErrorResponse>(
        { error: "bad_request" },
        errorStatus.bad_request,
      );
    }
    const { from, to } = asked.data;
    const { channels, guide } = runtime.state;
    const numbers = channels.map(({ number }) => number);
    return c.json<GuideResponse>(
      {
        from,
        to,
        guideEndsAt: guideEndsAt(guide && listedOnly(guide, numbers)),
        channels: guideWindow(guide, numbers, from, to),
      },
      200,
      { "Cache-Control": "no-store" },
    );
  };
