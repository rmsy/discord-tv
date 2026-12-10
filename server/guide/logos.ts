// Channel logos (D33): the server keeps its own copy of each `<icon>` the
// free guide names, so a viewer's browser never contacts Silicondust, and
// works out which are too dark to show on black. `docs/findings/logos.md`
// says what the real ones are like.
import { createHash } from "node:crypto";
import { access, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  channelLogoSchema,
  type ChannelLogo,
  type ChannelNumber,
} from "@discord-tv/shared";
import { z } from "zod";
import { readLimited, replaceFile } from "./io";
import { readPng, type RgbaImage } from "./png";

/** Where Silicondust keeps channel logos. Nothing else is fetched. */
export const SILICONDUST_LOGOS = "https://img.hdhomerun.com/channels/";

/** Where Silicondust's guide is downloaded from. */
const SILICONDUST_GUIDE = "https://api.hdhomerun.com";

/** The folder the copies are kept in, inside `config.guideCacheDir`. */
export const logosFolder = (guideCacheDir: string): string =>
  join(guideCacheDir, "logos");

/** What the copies are, inside `logosFolder`. */
export const MANIFEST_FILE = "logos.json";

/** A reply larger than this is refused. The guide's logos are a few kB. */
export const MAX_LOGO_BYTES = 1024 * 1024;

/** How long one logo may take, on the real clock. */
export const LOGO_TIMEOUT_MS = 15_000;

/** A logo under this contrast against black is drawn white (D33). */
export const MIN_CONTRAST_ON_BLACK = 3;

/** Redirects followed for one logo, each to an address that is allowed too. */
const MAX_REDIRECTS = 3;

/** The file part of a logo's address, which becomes the start of its id. */
const LOGO_FILE = /^([\w-]+)\.png$/;

/** A copy in the logos folder, or one a stop left half written. */
const COPY_FILE = /^[\w-]+\.png(\.partial)?$/;

/**
 * The name a logo's address gives it, such as `US19616` for
 * `https://img.hdhomerun.com/channels/US19616.png`, or null when the address
 * is not one the server fetches: a PNG straight under `base`, with no query.
 *
 * @param base A folder such as `SILICONDUST_LOGOS`, ending in `/`.
 */
export function logoName(address: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.search || url.hash || url.username || url.password) return null;
  if (!url.href.startsWith(base)) return null;
  return LOGO_FILE.exec(url.href.slice(base.length))?.[1] ?? null;
}

/**
 * The one folder logos are fetched from, for a guide downloaded from
 * `guideUrl`: Silicondust's for Silicondust's guide. A stand-in for
 * Silicondust, such as the fake device, keeps them under `/channels/` on its
 * own host, and then nothing of Silicondust's is fetched.
 */
export function logosBase(guideUrl: string): string {
  const { origin } = new URL(guideUrl);
  return origin === SILICONDUST_GUIDE
    ? SILICONDUST_LOGOS
    : `${origin}/channels/`;
}

/** sRGB's 256 levels as linear light, for relative luminance. */
const LINEAR = Array.from({ length: 256 }, (_, level) => {
  const c = level / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/**
 * The logo's contrast against black, as `docs/findings/logos.md` measured
 * it: the opacity-weighted mean relative luminance `L` of the pixels that
 * show, as `(L + 0.05) / 0.05`. Null when no pixel shows at all.
 */
export function contrastOnBlack({ pixels }: RgbaImage): number | null {
  let opacity = 0;
  let light = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = (pixels[at + 3] ?? 0) / 255;
    if (alpha === 0) continue;
    const luminance =
      0.2126 * (LINEAR[pixels[at] ?? 0] ?? 0) +
      0.7152 * (LINEAR[pixels[at + 1] ?? 0] ?? 0) +
      0.0722 * (LINEAR[pixels[at + 2] ?? 0] ?? 0);
    opacity += alpha;
    light += alpha * luminance;
  }
  return opacity === 0 ? null : (light / opacity + 0.05) / 0.05;
}

/**
 * What a downloaded file is as a logo: whether it is dark (D33), or null
 * when it is no logo at all, because it is not a PNG this server can read or
 * nothing in it shows.
 */
export function judgeLogo(bytes: Uint8Array): { dark: boolean } | null {
  let image: RgbaImage;
  try {
    image = readPng(bytes);
  } catch {
    return null;
  }
  const contrast = contrastOnBlack(image);
  return contrast === null ? null : { dark: contrast < MIN_CONTRAST_ON_BLACK };
}

// ---------------------------------------------------------------------------
// The copies on disk
// ---------------------------------------------------------------------------

/** Each logo kept, by the address the guide gives for it. */
export type KeptLogos = ReadonlyMap<string, ChannelLogo>;

const MANIFEST_VERSION = 1;

const manifestSchema = z.object({
  version: z.literal(MANIFEST_VERSION),
  logos: z.record(z.string(), channelLogoSchema),
});

/** The copy of the logo with this id. Check the id is a kept one first. */
export const logoFile = (folder: string, id: string): string =>
  join(folder, `${id}.png`);

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/**
 * The logos kept in `folder`, leaving out any whose file has gone. None when
 * nothing was kept yet. A list that cannot be read rejects, and is the
 * caller's to log.
 */
export async function readKeptLogos(folder: string): Promise<KeptLogos> {
  let text: string;
  try {
    text = await readFile(join(folder, MANIFEST_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw error;
  }
  const { logos } = manifestSchema.parse(JSON.parse(text));
  const kept = await Promise.all(
    Object.entries(logos).map(async ([address, logo]) =>
      (await exists(logoFile(folder, logo.id)))
        ? ([address, logo] as const)
        : null,
    ),
  );
  return new Map(kept.filter((entry) => entry !== null));
}

/** Replaces the list of kept logos whole. */
export async function writeKeptLogos(
  folder: string,
  logos: KeptLogos,
): Promise<void> {
  await replaceFile(
    join(folder, MANIFEST_FILE),
    JSON.stringify({
      version: MANIFEST_VERSION,
      logos: Object.fromEntries(logos),
    }),
  );
}

/**
 * The guide's logo addresses that are fetched (see `logoName`), each once:
 * those with no copy yet, or with `refresh` every one, to check the copies.
 */
export function logosToFetch(
  icons: Readonly<Record<ChannelNumber, string>>,
  kept: KeptLogos,
  base: string,
  refresh: boolean,
): Set<string> {
  return new Set(
    Object.values(icons).filter(
      (address) =>
        (refresh || !kept.has(address)) && logoName(address, base) !== null,
    ),
  );
}

/** The kept logos whose address the guide still names. */
export function namedLogos(
  icons: Readonly<Record<ChannelNumber, string>>,
  kept: KeptLogos,
): Map<string, ChannelLogo> {
  const named = new Set(Object.values(icons));
  return new Map([...kept].filter(([address]) => named.has(address)));
}

/**
 * Deletes every copy in `folder` that no kept logo uses: those of logos the
 * guide no longer names, the old picture of one that changed, and any a
 * stop left half written. Call it only between fetches.
 */
export async function removeUnusedCopies(
  folder: string,
  kept: KeptLogos,
): Promise<void> {
  const used = new Set([...kept.values()].map(({ id }) => `${id}.png`));
  const unused = (await readdir(folder)).filter(
    (file) => COPY_FILE.test(file) && !used.has(file),
  );
  // `force`: one already gone is no failure.
  await Promise.all(
    unused.map((file) => rm(join(folder, file), { force: true })),
  );
}

/** Each channel's logo, for the channels whose guide address has a copy. */
export function channelLogos(
  icons: Readonly<Record<ChannelNumber, string>>,
  kept: KeptLogos,
): Record<ChannelNumber, ChannelLogo> {
  const logos: Record<ChannelNumber, ChannelLogo> = {};
  for (const [number, address] of Object.entries(icons)) {
    const logo = kept.get(address);
    if (logo) logos[number] = logo;
  }
  return logos;
}

// ---------------------------------------------------------------------------
// Downloading one
// ---------------------------------------------------------------------------

export interface LogoDownload {
  /** The address the guide gives. */
  address: string;
  /** The folder it may be fetched from, and its redirects may lead to. */
  base: string;
  /** Where the copy is written. */
  folder: string;
  /** Aborted when the server stops. */
  signal: AbortSignal;
  /** Defaults to `LOGO_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/** The reply's bytes, refused once they pass `MAX_LOGO_BYTES`. */
async function readBytes(response: Response): Promise<Uint8Array> {
  // A reply that says it is too large is not read at all.
  if (Number(response.headers.get("Content-Length")) > MAX_LOGO_BYTES) {
    await response.body?.cancel();
    throw new Error("the logo is too large");
  }
  return readLimited(response, MAX_LOGO_BYTES, "the logo");
}

/**
 * Fetches one logo, checks it, and keeps a copy in `folder`.
 *
 * Its id is the name from its address and the start of a hash of its bytes,
 * such as `US19616-3fa2b1c4d5`. So an id always names the same picture, and
 * a browser that cached it for a day never shows an old one under it.
 *
 * @throws {Error} when the address is not allowed, the reply fails, is too
 *   large or too slow, or is no logo (see `judgeLogo`).
 */
export async function downloadLogo({
  address,
  base,
  folder,
  signal,
  timeoutMs = LOGO_TIMEOUT_MS,
}: LogoDownload): Promise<ChannelLogo> {
  const name = logoName(address, base);
  if (name === null) throw new Error("not an address logos come from");
  const limited = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);

  let url = address;
  let response: Response;
  for (let hops = 0; ; hops++) {
    response = await fetch(url, { redirect: "manual", signal: limited });
    if (response.status < 300 || response.status >= 400) break;
    await response.body?.cancel();
    const location = response.headers.get("Location");
    const next = location === null ? null : new URL(location, url).href;
    if (hops === MAX_REDIRECTS || next === null || !logoName(next, base)) {
      throw new Error(`the logo redirects to ${location ?? "nowhere"}`);
    }
    url = next;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`the logo answered ${response.status}`);
  }
  const bytes = await readBytes(response);
  const judged = judgeLogo(bytes);
  if (!judged) throw new Error("the logo is not a PNG that shows anything");

  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  const logo = { id: `${name}-${hash}`, dark: judged.dark };
  await replaceFile(logoFile(folder, logo.id), bytes);
  return logo;
}
