/** What `GET /config` answers. Ticket 6 mirrors this shape in `shared/`. */
interface SiteConfig {
  /** Who the offline screen says to reach out to. */
  contactName: string;
  /** Where the page finds the home server, with no trailing slash. */
  homeServerUrl: string;
}

export interface Env {
  CONTACT_NAME: string;
  HOME_SERVER_URL: string;
  ASSETS: Fetcher;
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/config") {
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
