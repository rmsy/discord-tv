// The parsed guide on disk, so that a restart does not download it again
// while it is fresh. It holds the guide and when to download next: never a
// `DeviceAuth`, which is read from the device for each download.
import { readFile } from "node:fs/promises";
import {
  channelNumberSchema,
  programmeSchema,
  timestampSchema,
  type ChannelNumber,
  type Timestamp,
} from "@discord-tv/shared";
import { z } from "zod";
import type { Guide } from "../core";
import { replaceFile } from "./io";

/** Bumped when the shape changes, so an older file is not believed. */
const CACHE_VERSION = 2;

const cacheSchema = z.object({
  version: z.literal(CACHE_VERSION),
  /** When the next download is due (D27). */
  nextDownloadAt: timestampSchema,
  guide: z.object({
    downloadedAt: timestampSchema,
    programmes: z.record(channelNumberSchema, z.array(programmeSchema)),
  }),
  /** `ParsedGuide.icons`. Which logos have a copy is kept with the copies. */
  icons: z.record(channelNumberSchema, z.string()),
});

export interface CachedGuide {
  /** Without `logos`. */
  guide: Guide;
  icons: Record<ChannelNumber, string>;
  nextDownloadAt: Timestamp;
}

/**
 * The cached guide, or null when there is none. A file that cannot be read
 * or is not a guide this version wrote rejects, and is the caller's to log.
 */
export async function readCache(file: string): Promise<CachedGuide | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const { guide, icons, nextDownloadAt } = cacheSchema.parse(JSON.parse(text));
  return { guide, icons, nextDownloadAt };
}

/** Replaces the cache whole (see `replaceFile`). */
export async function writeCache(
  file: string,
  { guide: { downloadedAt, programmes }, icons, nextDownloadAt }: CachedGuide,
): Promise<void> {
  await replaceFile(
    file,
    JSON.stringify({
      version: CACHE_VERSION,
      nextDownloadAt,
      guide: { downloadedAt, programmes },
      icons,
    }),
  );
}
