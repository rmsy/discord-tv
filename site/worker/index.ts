import { SITE_CONFIG_PATH, type SiteConfig } from "@discord-tv/shared";

export interface Env {
  CONTACT_NAME: string;
  HOME_SERVER_URL: string;
  ASSETS: Fetcher;
  /**
   * Which build of the site this is, the same one every page it serves was
   * built with. Set by `vite.config.ts` at build time, not in
   * `wrangler.jsonc`.
   */
  SITE_BUILD?: string;
  /**
   * The page's Sentry DSN, in the production environment only. The tunnel
   * forwards reports for it alone, and with none it forwards nothing.
   */
  SENTRY_DSN?: string;
}

/**
 * Names the build of the site on `/config`, so that a page left open can
 * tell it runs another. A header, not a field, as `SiteConfig` is the
 * frozen contract's. The page reads the same name from `SITE_VERSION_HEADER`
 * in `src/api/config.ts`. Not exported: the Workers runtime takes every
 * export of this module for a handler, and will not start with another.
 */
const SITE_VERSION_HEADER = "Site-Version";

/**
 * Where the page sends its reports to Sentry, so that ad blockers let them
 * through. The page names the same path in `TUNNEL_PATH`, in
 * `src/monitoring/tunnel.ts`.
 */
const TUNNEL_PATH = "/relay";

/** Far more than one report from the page ever holds. */
const MAX_REPORT_BYTES = 1024 * 1024;

/** The parts of a DSN that say where its reports go, and for which project. */
function readDsn(dsn: unknown): { key: string; envelopeUrl: string } | null {
  if (typeof dsn !== "string") return null;
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  const at = url.pathname.lastIndexOf("/");
  const projectId = url.pathname.slice(at + 1);
  if (url.protocol !== "https:" || !url.username || !/^\d+$/.test(projectId)) {
    return null;
  }
  const prefix = url.pathname.slice(0, at);
  return {
    key: url.username,
    envelopeUrl: `https://${url.host}${prefix}/api/${projectId}/envelope/`,
  };
}

/**
 * The request's body, or null as soon as it passes `limit` bytes, so that a
 * body sent without its length is never held whole.
 */
async function readUpTo(
  request: Request,
  limit: number,
): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    // The body of a request is always bytes.
    const reader = (request.body as ReadableStream<Uint8Array>).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/**
 * Forwards a report from the page to Sentry, the way Sentry's "Tunneling"
 * page asks of a tunnel on a server without its SDK: only the body, only for
 * an envelope whose DSN is the site's own, and only to that DSN's host. None
 * of the request's headers go on, so neither do the friend's cookies or
 * address. The page reads Sentry's answer for its status and how long to
 * hold off, so those come back.
 */
async function forwardReport(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  const own = readDsn(env.SENTRY_DSN);
  if (!own) return new Response(null, { status: 404 });
  const length = Number(request.headers.get("Content-Length"));
  if (length > MAX_REPORT_BYTES) return new Response(null, { status: 413 });
  const body = await readUpTo(request, MAX_REPORT_BYTES);
  if (!body) return new Response(null, { status: 413 });
  // An envelope starts with one line of JSON that names its DSN.
  const lineEnd = body.indexOf(10);
  let header: unknown;
  try {
    header = JSON.parse(
      new TextDecoder().decode(
        lineEnd === -1 ? body : body.subarray(0, lineEnd),
      ),
    );
  } catch {
    return new Response(null, { status: 400 });
  }
  const theirs = readDsn((header as { dsn?: unknown } | null)?.dsn);
  if (theirs?.key !== own.key || theirs.envelopeUrl !== own.envelopeUrl) {
    return new Response(null, { status: 403 });
  }
  let answer: Response;
  try {
    answer = await fetch(own.envelopeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body,
    });
  } catch {
    return new Response(null, { status: 502 });
  }
  // Sentry's answer names the report it stored; the page has no use for it.
  await answer.body?.cancel();
  const headers = new Headers();
  for (const name of ["Retry-After", "X-Sentry-Rate-Limits"]) {
    const value = answer.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(null, { status: answer.status, headers });
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === TUNNEL_PATH) return forwardReport(request, env);
    if (request.method === "GET" && pathname === SITE_CONFIG_PATH) {
      const config: SiteConfig = {
        contactName: env.CONTACT_NAME,
        homeServerUrl: env.HOME_SERVER_URL,
      };
      // Never cached, so a changed variable reaches every page on its next
      // load, and a newer site reaches every page that asks again.
      const headers = new Headers({ "Cache-Control": "no-store" });
      if (env.SITE_BUILD) headers.set(SITE_VERSION_HEADER, env.SITE_BUILD);
      return Response.json(config, { headers });
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
