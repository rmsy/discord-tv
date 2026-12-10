// `GET /logos/<id>.png`: a channel's logo (D33), from the copy the guide
// module keeps, so a viewer's browser never contacts Silicondust. `/channels`
// names each logo's id. Like every route it is behind the passcode check,
// with the passcode in the query, since an `<img>` cannot send a header.
import { readFile } from "node:fs/promises";
import { errorStatus, routes, type ErrorResponse } from "@discord-tv/shared";
import type { Context } from "hono";
import { logoFile, logosFolder } from "../guide";
import type { RouteFactory } from "./app";

/** A day: an id always names the same picture (see `downloadLogo`). */
export const LOGO_CACHE_CONTROL = "private, max-age=86400";

const LOGO_PATH = new RegExp(`^${routes.logos}/([\\w-]+)\\.png$`);

/**
 * The contract has no code of its own for an unknown file. A logo stands
 * for a channel, and an `<img>` reads only the status.
 */
const unknown = (c: Context) =>
  c.json<ErrorResponse>(
    { error: "unknown_channel" },
    errorStatus.unknown_channel,
  );

/** `GET /logos/*`. Answers the PNG, or a 404. */
export const createLogosRoute: RouteFactory = ({ config, runtime }) => {
  const folder = logosFolder(config.guideCacheDir);
  return async (c) => {
    const id = LOGO_PATH.exec(c.req.path)?.[1];
    const logos = Object.values(runtime.state.guide?.logos ?? {});
    // Only an id the server handed out ever becomes part of a path.
    if (id === undefined || !logos.some((logo) => logo.id === id)) {
      return unknown(c);
    }
    let png: Buffer;
    try {
      png = await readFile(logoFile(folder, id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return unknown(c);
      throw error;
    }
    return c.body(new Uint8Array(png), 200, {
      "Content-Type": "image/png",
      "Cache-Control": LOGO_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    });
  };
};
