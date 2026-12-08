import { z } from "zod";
import {
  availabilitySchema,
  channelNowNextSchema,
  channelNumberSchema,
  drawerTabSchema,
  guideResponseSchema,
  rememberedSchema,
  siteConfigSchema,
  stillWatchingSchema,
  streamTracksSchema,
  timestampSchema,
  tuneFailureSchema,
  viewerCountsSchema,
} from "../index";

/** What every scene has, whatever the home server answered. */
const sceneBase = {
  title: z.string().min(1),
  /** The screens in `design/` that draw this scene. Empty when none does. */
  design: z.array(z.string().endsWith(".dc.html")),
  /** The wall clock. */
  now: timestampSchema,
  config: siteConfigSchema,
  remembered: rememberedSchema,
};

/** The channel on screen and what its stream carries. */
const pictureSchema = z.object({
  channel: channelNumberSchema,
  tracks: streamTracksSchema,
  /** The caption track in use. Null when captions are off. */
  captionTrack: z.string().nullable(),
  audioTrack: z.string(),
  /** The caption on screen at this moment. */
  captionLine: z.string().nullable(),
});

/** The one panel or menu that is open. */
const openSchema = z.discriminatedUnion("panel", [
  z.object({ panel: z.literal("drawer") }),
  z.object({
    panel: z.literal("guide"),
    /** Which day the sheet is on: 0 is today, 1 is tomorrow. */
    day: z.number().int().nonnegative(),
    /** The window of the guide that day shows. */
    window: guideResponseSchema,
  }),
  z.object({ panel: z.literal("captions-audio") }),
  z.object({ panel: z.literal("watching") }),
  z.object({ panel: z.literal("shortcuts") }),
]);

/** The home server let the page in. */
const grantedSceneSchema = z.object({
  ...sceneBase,
  access: z.literal("granted"),
  channels: z.array(channelNowNextSchema),
  viewers: viewerCountsSchema,
  availability: availabilitySchema,

  /** Null while there is no picture: a first visit, before anything plays. */
  picture: pictureSchema.nullable(),
  /** The channel being tuned, while the page waits for its picture. */
  tuning: channelNumberSchema.nullable(),
  /** The channel that could not be tuned, and what the server answered. */
  failure: z
    .object({ channel: channelNumberSchema, error: tuneFailureSchema })
    .nullable(),

  muted: z.boolean(),
  /** Hidden once the viewer has been still for a moment. */
  controls: z.enum(["shown", "hidden"]),
  open: openSchema.nullable(),
  /** The tab the channel list is on, in the drawer and on the phone (D13). */
  drawerTab: drawerTabSchema,
  /**
   * What the last heartbeat answered, or null before the first one. "Still
   * watching?" is showing once `now` has reached its `asksAt`.
   */
  stillWatching: stillWatchingSchema.nullable(),
  /** The digits typed so far, while a channel number is being entered. */
  numberEntry: z
    .string()
    .regex(/^[\d.]+$/)
    .nullable(),
});
export type GrantedScene = z.infer<typeof grantedSceneSchema>;

/**
 * Everything a page holds at one moment, enough to draw one screen. It is not
 * part of what the site and the home server exchange: it is the shape of the
 * fixtures the scene gallery and the screen tickets are built from.
 */
export const sceneSchema = z.discriminatedUnion("access", [
  grantedSceneSchema,
  /** The home server refused the passcode. */
  z.object({ ...sceneBase, access: z.literal("private") }),
  /** The home server did not answer. */
  z.object({
    ...sceneBase,
    access: z.literal("offline"),
    /** When the page last tried. */
    lastCheckedAt: timestampSchema,
  }),
]);
export type Scene = z.infer<typeof sceneSchema>;
