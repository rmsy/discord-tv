import { SITE_CONFIG_PATH, type SiteConfig } from "@discord-tv/shared";

export interface Env {
  CONTACT_NAME: string;
  HOME_SERVER_URL: string;
  ASSETS: Fetcher;
  /** Which upload of the Worker, and so of the site, is answering. */
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

/**
 * Names the version of the site on `/config`, so that a page left open can
 * tell a newer one is out. A header, not a field, as `SiteConfig` is the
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
      const version = env.CF_VERSION_METADATA?.id;
      if (version) headers.set(SITE_VERSION_HEADER, version);
      return Response.json(config, { headers });
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
