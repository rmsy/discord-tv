/**
 * Where the page sends its reports: a path on its own origin, which the
 * Worker forwards to Sentry (`site/worker/index.ts`), so that ad blockers
 * let them through. The Worker writes the same path, and `wrangler.jsonc`
 * sends it to the Worker before the built app.
 */
export const TUNNEL_PATH = "/relay";
