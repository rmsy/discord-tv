import * as Sentry from "@sentry/react";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startMonitoring } from ".";
import { TUNNEL_PATH } from "./tunnel";

// The real SDK, end to end, up to the request that would leave the page.
// A made-up passcode goes in everywhere the page's own passcode can show
// up, in a query and in a fragment, and must come out nowhere.
const SECRET = "Zq7xSecretPass";
// With a single quote, which an address leaves as it is.
const IN_FRAGMENT = "Wk3y'FragmentPass";
const DSN = "https://abc123@o1.ingest.us.sentry.io/42";
const HOME = "https://home.example";

/** The bodies of everything the SDK sent through the tunnel. */
const sent: string[] = [];

async function bodyText(body: unknown): Promise<string> {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  return new Response(body as BodyInit).text();
}

beforeAll(() => {
  history.replaceState(
    null,
    "",
    `/?passcode=${SECRET}#passcode=${IN_FRAGMENT}`,
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith(TUNNEL_PATH)) {
        sent.push(await bodyText(init?.body));
        return new Response("{}");
      }
      return new Response("#EXTM3U", { status: 200 });
    }),
  );
  startMonitoring(DSN, "test-release");
});

afterAll(async () => {
  await Sentry.close();
  vi.unstubAllGlobals();
});

function xhr(url: string): Promise<void> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.addEventListener("loadend", () => resolve());
    request.open("GET", url);
    request.send();
  });
}

test("a passcode reaches Sentry nowhere, in a query or in a fragment", async () => {
  // A fetch breadcrumb, as hls.js or the page's own calls leave.
  await fetch(`${HOME}/hls/7.1/index.m3u8?passcode=${SECRET}`);
  await fetch(`${HOME}/channels#passcode=${IN_FRAGMENT}`);
  // An XHR breadcrumb. Nothing answers on port 9, so it ends at once.
  await xhr(`http://127.0.0.1:9/hls/7.1/1.ts?passcode=${SECRET}`);
  await xhr(`http://127.0.0.1:9/logos/a.png#passcode=${IN_FRAGMENT}`);
  // Navigations, from and to addresses that carry it.
  history.pushState(null, "", `/?a=1&passcode=${SECRET}`);
  history.pushState(null, "", `/#passcode=${IN_FRAGMENT}`);
  history.pushState(null, "", `/?passcode=${SECRET}#passcode=${IN_FRAGMENT}`);
  // A console line, with an error in it.
  console.warn(new Error(`events failed: ${HOME}/events?passcode=${SECRET}`));
  // And an error with it in its message.
  Sentry.captureException(
    new Error(
      `GET ${HOME}/hls/7.1/index.m3u8?passcode=${SECRET}#passcode=${IN_FRAGMENT} failed`,
    ),
  );
  await Sentry.flush(5000);

  const everything = sent.join("\n");
  // Something was sent: the error, with the breadcrumbs above.
  expect(everything).toContain('"type":"event"');
  expect(everything).toContain("/hls/7.1/index.m3u8");
  expect(everything).toContain("127.0.0.1:9/hls/7.1/1.ts");
  expect(everything).toContain('"category":"navigation"');
  expect(everything).toContain("test-release");
  // The browser and OS go, and nothing that names the friend.
  expect(everything).toContain('"User-Agent"');
  expect(everything).not.toContain("ip_address");
  expect(everything).not.toContain('"culture"');
  // And the passcode nowhere in it.
  expect(everything).not.toContain(SECRET);
  expect(everything).not.toContain(IN_FRAGMENT);
  expect(everything).not.toContain("FragmentPass");
});
