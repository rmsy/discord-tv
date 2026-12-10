import { z } from "zod";

/**
 * A moment, in milliseconds since the Unix epoch. Every time in the contract
 * is one of these, so nothing depends on a time zone or on parsing a date.
 */
export const timestampSchema = z.number().int().nonnegative();
export type Timestamp = z.infer<typeof timestampSchema>;

/**
 * A channel's number as the device and the guide write it: "7.1", "55.12" or
 * "5007". It is the channel's id everywhere in the contract.
 */
export const channelNumberSchema = z.string().regex(/^\d+(\.\d+)?$/);
export type ChannelNumber = z.infer<typeof channelNumberSchema>;

/**
 * A channel's logo, from the `<icon>` the free guide gives the channel (D33).
 * The home server keeps its own copy and serves it at
 * `GET /logos/<id>.png`, so a viewer's browser never contacts Silicondust.
 */
export const channelLogoSchema = z.object({
  /**
   * The server's name for the image, made of letters, digits, `-` and `_`,
   * such as the guide's `US19616`. Its form is the server's business: the
   * site only puts it in the logo's address. Channels may share one.
   */
  id: z.string().regex(/^[\w-]+$/),
  /**
   * True when the logo is under 3:1 contrast against black, so the page
   * draws it white. Every other logo keeps its colours.
   */
  dark: z.boolean(),
});
export type ChannelLogo = z.infer<typeof channelLogoSchema>;

export const channelSchema = z.object({
  number: channelNumberSchema,
  /** The station's short name, such as "WDTV". Names are not unique. */
  name: z.string().min(1),
  /**
   * Null when the guide gives the channel no logo, or the server has no copy
   * of it yet. The page then shows the name in the logo's place.
   *
   * The server always sends it. It may be left out only so that code written
   * before logos still compiles; a page reads a missing logo as null.
   */
  logo: channelLogoSchema.nullable().optional(),
});
export type Channel = z.infer<typeof channelSchema>;

export const programmeSchema = z
  .object({
    title: z.string().min(1),
    /** The episode or event, such as "Harbor City at Lakeview". */
    subtitle: z.string().min(1).nullable(),
    startsAt: timestampSchema,
    endsAt: timestampSchema,
  })
  .refine((programme) => programme.endsAt > programme.startsAt, {
    path: ["endsAt"],
    error: "A programme ends after it starts.",
  });
export type Programme = z.infer<typeof programmeSchema>;

/** Both are null for a channel the guide knows nothing about. */
export const nowNextSchema = z.object({
  now: programmeSchema.nullable(),
  next: programmeSchema.nullable(),
});
export type NowNext = z.infer<typeof nowNextSchema>;

export const channelNowNextSchema = channelSchema.extend(nowNextSchema.shape);
export type ChannelNowNext = z.infer<typeof channelNowNextSchema>;

/**
 * `GET /channels`: every channel a friend can watch, in the order they are
 * listed, each with what is on now and next.
 */
export const channelsResponseSchema = z.object({
  channels: z.array(channelNowNextSchema),
});
export type ChannelsResponse = z.infer<typeof channelsResponseSchema>;
