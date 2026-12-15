// The parsed guide on disk, so that a restart does not download it again.
// Only the guide is written: never the `DeviceAuth` it was downloaded with.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { guideSchema, type Guide } from "../core";

/**
 * @returns Null when no guide has been cached yet.
 * @throws When the file is there and cannot be read as a guide.
 */
export async function readGuideCache(file: string): Promise<Guide | null> {
  let json: string;
  try {
    json = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const guide = guideSchema.safeParse(JSON.parse(json));
  // Its own message would name every programme that is wrong.
  if (!guide.success) throw new Error("The cached guide is not a guide");
  return guide.data;
}

/**
 * Written beside the file and moved over it, so that a server stopped in the
 * middle leaves the old guide whole.
 */
export async function writeGuideCache(
  file: string,
  guide: Guide,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const unfinished = `${file}.tmp`;
  await writeFile(unfinished, JSON.stringify(guide));
  await rename(unfinished, file);
}
