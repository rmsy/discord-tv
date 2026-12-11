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
}

/**
 * Names the build of the site on `/config`, so that a page left open can
 * tell it runs another. A header, not a field, as `SiteConfig` is the
 * frozen contract's. The page reads the same name from `SITE_VERSION_HEADER`
 * in `src/api/config.ts`. Not exported: the Workers runtime takes every
 * export of this module for a handler, and will not start with another.
 */
const SITE_VERSION_HEADER = "Site-Version";

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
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
