import { z } from "zod";
import {
  channelNumberSchema,
  programmeSchema,
  timestampSchema,
} from "./channels";

/**
 * The query of `GET /guide?from=…&to=…`. The page picks the window, a day tab
 * for example, so the server never needs the viewer's time zone.
 */
const queryTimestampSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(timestampSchema);

export const guideQuerySchema = z
  .object({ from: queryTimestampSchema, to: queryTimestampSchema })
  .refine((query) => query.to > query.from, {
    path: ["to"],
    error: "The window ends after it starts.",
  });
export type GuideQuery = z.infer<typeof guideQuerySchema>;

export const guideChannelSchema = z.object({
  number: channelNumberSchema,
  /**
   * Every programme that is on at some point in the window, in order. A
   * programme that starts before the window or ends after it is included
   * whole. Empty for a channel the guide knows nothing about.
   */
  programmes: z.array(programmeSchema),
});
export type GuideChannel = z.infer<typeof guideChannelSchema>;

/** One row per channel of `GET /channels`, in the same order. */
export const guideResponseSchema = z.object({
  from: timestampSchema,
  to: timestampSchema,
  /**
   * Where the guide's data ends, on any channel. The free guide reaches about
   * two days ahead, so a window can run past it. Null when there is no guide.
   */
  guideEndsAt: timestampSchema.nullable(),
  channels: z.array(guideChannelSchema),
});
export type GuideResponse = z.infer<typeof guideResponseSchema>;
