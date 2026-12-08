// `GET /hls/…`: the playlists and segments of channels that are on (S1).
// Everyone on a channel plays the same files, which ffmpeg and the
// supervisor write into the channel's own folder (`server/transcode/`).
// The access check is in front of this route like every other, and a page
// sends the passcode in the query of every request.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { errorStatus, routes, type ErrorResponse } from "@discord-tv/shared";
import type { RouteFactory } from "./app";

const CONTENT_TYPE = {
  m3u8: "application/vnd.apple.mpegurl",
  ts: "video/mp2t",
} as const;

/**
 * The only addresses there are: a channel, then a playlist or a segment at
 * any depth inside the channel's folder. Every name on the way is letters,
 * digits and "_" alone, so nothing that matches can lead out of the
 * folder: there is no "..", no "%" to hide one behind, no "\" and no empty
 * name. What is matched here is the very text that is joined to the
 * folder, with nothing decoding it in between. The channel is only looked
 * up, never made part of a path.
 */
const HLS_FILE = new RegExp(
  // \w is [A-Za-z0-9_] without the "u" or "i" flags.
  `^${routes.hls}/([^/]+)/((?:\\w+/)*\\w+\\.(${Object.keys(CONTENT_TYPE).join("|")}))$`,
);

/** Errors that say the file is not there, cannot be, or is not a file. */
const NOT_THERE = new Set(["ENOENT", "ENOTDIR", "EISDIR", "ENAMETOOLONG"]);

export const createHlsRoute: RouteFactory = (server) => async (c) => {
  const fail = (error: "bad_request" | "unknown_channel"): Response =>
    c.json<ErrorResponse>({ error }, errorStatus[error]);

  const asked = HLS_FILE.exec(c.req.path);
  if (!asked) return fail("bad_request");
  const [, channel = "", file = "", kind] = asked;

  // Null unless the channel is on: nothing is served for a channel nobody
  // watches, whatever an earlier run of the server left in its folder. The
  // path is the supervisor's own and takes nothing from `channel` as it was
  // written.
  const folder = server.transcoder.run(channel)?.folder() ?? null;
  // A 404 for a file that is not there, which is all a player reads. The
  // contract has no code of its own for it, and this is its nearest.
  if (!folder) return fail("unknown_channel");

  let bytes: Uint8Array<ArrayBuffer>;
  try {
    // Whole, and not as a stream: a segment is a megabyte or two, and a
    // stream made for a HEAD request, whose body is dropped unread, would
    // never be closed.
    bytes = await readFile(join(folder, file));
  } catch (error) {
    // Not written yet, or too old: ffmpeg keeps the last few segments. Or
    // the channel stopped a moment ago.
    if (NOT_THERE.has((error as NodeJS.ErrnoException).code ?? "")) {
      return fail("unknown_channel");
    }
    throw error;
  }

  return c.body(bytes, 200, {
    "Content-Type": CONTENT_TYPE[kind as keyof typeof CONTENT_TYPE],
    // A playlist changes every segment. A segment's name is used again the
    // next time its channel starts, for another picture, so no browser may
    // keep one either.
    "Cache-Control": "no-store",
  });
};
