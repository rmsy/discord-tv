import { z } from "zod";
import { channelNumberSchema } from "./channels";

export const drawerTabSchema = z.enum(["all", "favorites"]);
export type DrawerTab = z.infer<typeof drawerTabSchema>;

/**
 * What the browser remembers between visits (C3, C4, D13). It stays in the
 * browser: none of it is ever sent to the home server.
 */
export const rememberedSchema = z.object({
  lastChannel: channelNumberSchema.nullable(),
  /** From 0 to 1. */
  volume: z.number().min(0).max(1),
  favorites: z.array(channelNumberSchema),
  /** The tab the channel list was last on. Null until the viewer picks one. */
  drawerTab: drawerTabSchema.nullable(),
});
export type Remembered = z.infer<typeof rememberedSchema>;
