import { z } from "zod";
import { channelNumberSchema } from "./channels";

/**
 * How many pages are watching each channel. A channel nobody watches is left
 * out. The total across channels is the top bar's "5 watching".
 */
export const viewerCountsSchema = z.record(
  channelNumberSchema,
  z.number().int().positive(),
);
export type ViewerCounts = z.infer<typeof viewerCountsSchema>;

/**
 * Which channels can be watched right now (T3, T4). Either any channel can,
 * or only the ones in `joinable`: channels that are already on for a friend.
 * It never says why, and never how many there could be (D5).
 */
export const availabilitySchema = z.discriminatedUnion("anyChannel", [
  z.object({ anyChannel: z.literal(true) }),
  z.object({
    anyChannel: z.literal(false),
    joinable: z.array(channelNumberSchema),
  }),
]);
export type Availability = z.infer<typeof availabilitySchema>;

/**
 * What `GET /events` pushes. Each server-sent event has no event name and one
 * JSON `PushedEvent` as its data. The first is always a snapshot. Every event
 * carries its whole value, never a change to it, so a missed one does no harm.
 * The same events go to every page.
 */
export const pushedEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("snapshot"),
    viewers: viewerCountsSchema,
    availability: availabilitySchema,
  }),
  z.object({ type: z.literal("viewers"), viewers: viewerCountsSchema }),
  z.object({
    type: z.literal("availability"),
    availability: availabilitySchema,
  }),
]);
export type PushedEvent = z.infer<typeof pushedEventSchema>;
