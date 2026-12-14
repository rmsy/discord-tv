import { expect, test, type Request } from "@playwright/test";
import { TUNNEL_PATH } from "../site/src/monitoring/tunnel";
import { channelAt, useHarness } from "./helpers/harness";
import { expectWatching } from "./helpers/page";

// The page with Sentry started, as a production build starts it, carries
// its trace on to the home server as `sentry-trace` and `baggage` while it
// loads. The real home server must let both headers through its preflight,
// or the page would take the refusal for a home server that is off. No
// development build starts Sentry, so this is the monitoring's development
// page (site/src/monitoring/dev/), which is the page itself with Sentry on.

const PAGE = "/src/monitoring/dev/traced.html";

const harness = useHarness({ devPage: PAGE });

interface Asked {
  path: string;
  headers: Record<string, string>;
}

test("the page plays with its trace carried to the home server", async ({
  page,
}) => {
  // Its reports, which go nowhere from here.
  await page.route(`**${TUNNEL_PATH}`, (route) =>
    route.fulfill({ status: 200 }),
  );
  // The headers the page gave each request, read as it goes: a request
  // hls.js gives up on, or the event stream, may never have the browser's
  // own headers to wait for.
  const requests: Asked[] = [];
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    if (url.origin !== harness.homeServer.url) return;
    requests.push({
      path: url.pathname,
      headers: request.headers(),
    });
  });

  const passcode = encodeURIComponent(harness.passcode);
  await page.goto(`${harness.site}${PAGE}?passcode=${passcode}`);
  await expectWatching(page, channelAt(harness, 0));

  const carried = (path: string) =>
    requests.filter(
      ({ path: asked, headers }) =>
        asked === path && "sentry-trace" in headers && "baggage" in headers,
    );
  // The first thing it asks, and the channel it starts as it opens.
  expect(carried("/channels").length).toBeGreaterThan(0);
  expect(carried("/watch").length).toBeGreaterThan(0);
  // Never the picture's own files or the event stream.
  const others = requests.filter(
    ({ path }) => path.startsWith("/hls/") || path === "/events",
  );
  expect(others.length).toBeGreaterThan(0);
  for (const { path, headers } of others) {
    expect(Object.keys(headers), path).not.toContain("sentry-trace");
    expect(Object.keys(headers), path).not.toContain("baggage");
  }
});
