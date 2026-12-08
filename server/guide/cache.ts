// The parsed guide on disk, so that a restart does not download it again
// while it is fresh. It holds the guide and when to download next: never a
// `DeviceAuth`, which is read from the device for each download.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  channelNumberSchema,
  programmeSchema,
  timestampSchema,
  type Timestamp,
} from "@discord-tv/shared";
import { z } from "zod";
import type { Guide } from "../core";

/** Bumped when the shape changes, so an older file is not believed. */
const CACHE_VERSION = 1;

const cacheSchema = z.object({
  version: z.literal(CACHE_VERSION),
  /** When the next download is due (D27). */
  nextDownloadAt: timestampSchema,
  guide: z.object({
    downloadedAt: timestampSchema,
    programmes: z.record(channelNumberSchema, z.array(programmeSchema)),
  }),
});

export interface CachedGuide {
  guide: Guide;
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
  const { guide, nextDownloadAt } = cacheSchema.parse(JSON.parse(text));
  return { guide, nextDownloadAt };
}

/**
 * Replaces the cache whole: it is written beside the old one and renamed
 * over it, so a stop in the middle leaves one or the other, never half.
 */
export async function writeCache(
  file: string,
  { guide, nextDownloadAt }: CachedGuide,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const partial = `${file}.partial`;
  await writeFile(
    partial,
    JSON.stringify({ version: CACHE_VERSION, nextDownloadAt, guide }),
  );
  await rename(partial, file);
}
