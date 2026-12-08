import { SITE_CONFIG_PATH, type SiteConfig } from "@discord-tv/shared";

export interface Env {
  CONTACT_NAME: string;
  HOME_SERVER_URL: string;
  ASSETS: Fetcher;
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === SITE_CONFIG_PATH) {
      const config: SiteConfig = {
        contactName: env.CONTACT_NAME,
        homeServerUrl: env.HOME_SERVER_URL,
      };
      // Never cached, so a changed variable reaches every page on its next load.
      return Response.json(config, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
