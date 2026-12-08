import {
  setImmediate as settle,
  setTimeout as sleep,
} from "node:timers/promises";
import {
  errorStatus,
  passcodeHeaders,
  routes,
  withPasscodeQuery,
} from "@discord-tv/shared";
import { MINUTE } from "@discord-tv/shared/fixtures";
import { Hono } from "hono";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import { FakeClock } from "../testing/fake-clock";
import {
  startTestServer,
  TEST_PASSCODE,
  type TestServer,
} from "../testing/harness";
import { addressOf, createAccessCheck, SLOWDOWN } from "./access";

/** The one refusal, exactly as it is sent. */
const UNAUTHORIZED = '{"error":"unauthorized"}';
const WRONG = "let me in & watch? 99%";

/**
 * A request that may be kept waiting. `settle()` lets it go as far as it can
 * without the clock, and `answered()` then says whether its answer came.
 */
function watch<Answer>(asked: Promise<Answer>): {
  asked: Promise<Answer>;
  answered: () => boolean;
} {
  let answered = false;
  void asked.then(() => (answered = true));
  return { asked, answered: () => answered };
}

/** Uses up the wrong tries that are refused at once. */
async function useFreeTries(
  wrongTry: (n: number) => Promise<{ status: number }>,
): Promise<void> {
  for (let n = 0; n < SLOWDOWN.freeTries; n += 1) {
    expect((await wrongTry(n)).status).toBe(errorStatus.unauthorized);
  }
}

// ---------------------------------------------------------------------------
// The check by itself, in front of one route, on a clock moved by hand
// ---------------------------------------------------------------------------

describe("the access check", () => {
  const PASSCODE = "open sesame & 100%";
  const HOME = "203.0.113.1";
  const ELSEWHERE = "198.51.100.1";

  let clock: FakeClock;
  let app: Hono;

  const appWith = (passcode: string): Hono => {
    const app = new Hono();
    app.use(createAccessCheck({ config: { passcode }, runtime: { clock } }));
    app.get("/in", (c) => c.text("in"));
    return app;
  };

  beforeEach(() => {
    clock = new FakeClock(Date.UTC(2026, 11, 8));
    app = appWith(PASSCODE);
  });

  /** Asks from `from`, with the passcode in the header unless told otherwise. */
  function ask(
    passcode: string | null,
    options: {
      from?: string | null;
      headers?: Record<string, string>;
      path?: string;
    } = {},
  ): Promise<Response> {
    const { from = HOME, headers = {}, path = "/in" } = options;
    return Promise.resolve(
      app.request(
        path,
        {
          headers: {
            ...(passcode === null ? {} : passcodeHeaders(passcode)),
            ...headers,
          },
        },
        from === null ? {} : { incoming: { socket: { remoteAddress: from } } },
      ),
    );
  }

  /** The same, once the check has answered it or begun to make it wait. */
  async function asking(
    ...request: Parameters<typeof ask>
  ): Promise<ReturnType<typeof watch<Response>>> {
    const watched = watch(ask(...request));
    await settle();
    return watched;
  }

  async function expectRefused(response: Response): Promise<void> {
    expect(response.status).toBe(errorStatus.unauthorized);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    // One shape, whatever was wrong, and nothing of what was sent.
    expect(await response.text()).toBe(UNAUTHORIZED);
  }

  test("lets the passcode through in the header", async () => {
    const response = await ask(PASSCODE);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("in");
  });

  test("lets the passcode through in the query", async () => {
    const response = await ask(null, {
      path: withPasscodeQuery("/in", PASSCODE),
    });
    expect(response.status).toBe(200);
  });

  test("checks the header when a request carries both", async () => {
    await expectRefused(
      await ask(WRONG, { path: withPasscodeQuery("/in", PASSCODE) }),
    );
    const rightHeader = await ask(PASSCODE, {
      path: withPasscodeQuery("/in", WRONG),
    });
    expect(rightHeader.status).toBe(200);
  });

  test.each([
    ["none at all", {}],
    ["an empty one in the query", { path: "/in?passcode=" }],
    ["a header that is not a bearer", { headers: { Authorization: PASSCODE } }],
    [
      "one that cannot be decoded",
      { headers: { Authorization: "Bearer %E0%A4%A" } },
    ],
  ])("refuses %s", async (_, options) => {
    await expectRefused(await ask(null, options));
  });

  test.each([
    ["another passcode", WRONG],
    ["the start of the passcode", PASSCODE.slice(0, -1)],
    ["the passcode and more", `${PASSCODE}!`],
    ["the passcode in other letters", PASSCODE.toUpperCase()],
    ["the passcode with a space after it", `${PASSCODE} `],
  ])("refuses %s, in the header or in the query", async (_, passcode) => {
    await expectRefused(await ask(passcode));
    await expectRefused(
      await ask(null, { path: withPasscodeQuery("/in", passcode) }),
    );
  });

  test("takes only the passcode it was started with", async () => {
    app = appWith("the new passcode");
    await expectRefused(await ask(PASSCODE));
    expect((await ask("the new passcode")).status).toBe(200);
  });

  describe("slows repeated wrong tries from one address", () => {
    test("the first few are refused at once, then each waits twice as long", async () => {
      await useFreeTries(() => ask(WRONG));

      for (const wait of [1000, 2000, 4000, 5000, 5000, 5000]) {
        const slowed = await asking(WRONG);
        expect(slowed.answered()).toBe(false);
        clock.advance(wait - 1);
        await settle();
        expect(slowed.answered()).toBe(false);

        clock.advance(1);
        await expectRefused(await slowed.asked);
      }
    });

    test("a passcode in the query is a try like any other", async () => {
      const path = withPasscodeQuery("/in", WRONG);
      await useFreeTries(() => ask(null, { path }));
      expect((await asking(null, { path })).answered()).toBe(false);
    });

    test("the right passcode is never kept waiting", async () => {
      await useFreeTries(() => ask(WRONG));
      const slowed = await asking(WRONG);

      expect((await ask(PASSCODE)).status).toBe(200);
      // And it does not give whoever is guessing a fresh start.
      const next = await asking(WRONG);
      expect(next.answered()).toBe(false);

      clock.advance(SLOWDOWN.longestWaitMs);
      await Promise.all([slowed.asked, next.asked]);
    });

    test("a request with no passcode is not counted as a try", async () => {
      for (let n = 0; n < SLOWDOWN.freeTries * 3; n += 1) {
        await expectRefused(await ask(null));
      }
      expect((await asking(WRONG)).answered()).toBe(true);
    });

    test("one address's tries do not slow another", async () => {
      await useFreeTries(() => ask(WRONG));
      expect((await asking(WRONG)).answered()).toBe(false);

      await expectRefused(await ask(WRONG, { from: ELSEWHERE }));
      expect((await ask(PASSCODE, { from: ELSEWHERE })).status).toBe(200);
    });

    test("an address that stays quiet for fifteen minutes starts afresh", async () => {
      await useFreeTries(() => ask(WRONG));
      clock.advance(15 * MINUTE - 1);
      const slowed = await asking(WRONG);
      expect(slowed.answered()).toBe(false);
      // That try was not quiet: the fifteen minutes start again from it.
      clock.advance(15 * MINUTE - 1);
      await slowed.asked;
      const still = await asking(WRONG);
      expect(still.answered()).toBe(false);

      clock.advance(15 * MINUTE);
      await still.asked;
      expect((await asking(WRONG)).answered()).toBe(true);
    });

    test("only so many wait from one address, and the rest are refused unread", async () => {
      await useFreeTries(() => ask(WRONG));
      const waiting = [];
      for (let n = 0; n < SLOWDOWN.waitingPerAddress; n += 1) {
        waiting.push(await asking(WRONG));
      }
      expect(waiting.some(({ answered }) => answered())).toBe(false);

      // At once, and the same whether it was right or wrong.
      await expectRefused(await ask(WRONG));
      await expectRefused(await ask(PASSCODE));
      // Nobody else is refused for it.
      expect((await ask(PASSCODE, { from: ELSEWHERE })).status).toBe(200);

      // The first of them waited one second. Once it is answered there is
      // room again, and the right passcode is let through.
      clock.advance(1000);
      await waiting[0]?.asked;
      expect((await ask(PASSCODE)).status).toBe(200);

      // And the next wrong try waits its turn like the others.
      const next = await asking(WRONG);
      expect(next.answered()).toBe(false);
      clock.advance(SLOWDOWN.longestWaitMs);
      await Promise.all([next.asked, ...waiting.map(({ asked }) => asked)]);
    });

    test("only so many wait in all, and an address with no wrong tries never notices", async () => {
      const addresses = SLOWDOWN.waitingInAll / SLOWDOWN.waitingPerAddress;
      const waiting = [];
      for (let a = 0; a < addresses; a += 1) {
        const from = `198.51.100.${a + 1}`;
        await useFreeTries(() => ask(WRONG, { from }));
        for (let n = 0; n < SLOWDOWN.waitingPerAddress; n += 1) {
          waiting.push(await asking(WRONG, { from }));
        }
      }
      expect(waiting.some(({ answered }) => answered())).toBe(false);

      // One more address that has used its free tries finds no room.
      await useFreeTries(() => ask(WRONG));
      await expectRefused(await ask(WRONG));
      await expectRefused(await ask(PASSCODE));
      // A friend at an address that never got it wrong is let through, and
      // an address's first wrong tries are still refused at once.
      const friend = "192.0.2.7";
      expect((await ask(PASSCODE, { from: friend })).status).toBe(200);
      await expectRefused(await ask(WRONG, { from: friend }));

      clock.advance(SLOWDOWN.longestWaitMs);
      await Promise.all(waiting.map(({ asked }) => asked));
      expect((await ask(PASSCODE)).status).toBe(200);
    });

    test("remembers only so many addresses, and forgets the quietest first", async () => {
      await useFreeTries(() => ask(WRONG));
      await useFreeTries(() => ask(WRONG, { from: ELSEWHERE }));
      clock.advance(MINUTE);
      // HOME is heard from again, so ELSEWHERE is now the quietest.
      const again = await asking(WRONG);
      clock.advance(1000);
      await again.asked;

      for (let n = 0; n < SLOWDOWN.addresses - 1; n += 1) {
        const from = `10.${n >> 16}.${(n >> 8) & 255}.${n & 255}`;
        expect((await ask(WRONG, { from })).status).toBe(401);
      }

      // HOME was kept. ELSEWHERE was forgotten, and is refused at once again.
      expect((await asking(WRONG)).answered()).toBe(false);
      expect((await asking(WRONG, { from: ELSEWHERE })).answered()).toBe(true);
    });
  });

  describe("tells addresses apart", () => {
    test("behind a proxy on this machine, by who the proxy says asked", async () => {
      const forwarded = (address: string) => ({
        from: "127.0.0.1",
        headers: { "X-Forwarded-For": address },
      });
      await useFreeTries(() => ask(WRONG, forwarded(HOME)));

      expect((await asking(WRONG, forwarded(HOME))).answered()).toBe(false);
      expect((await asking(WRONG, forwarded(ELSEWHERE))).answered()).toBe(true);
    });

    test("from anywhere else, never by a header that could say anything", async () => {
      const forwarded = (n: number) => ({
        headers: { "X-Forwarded-For": `192.0.2.${n}` },
      });
      await useFreeTries((n) => ask(WRONG, forwarded(n)));

      expect((await asking(WRONG, forwarded(200))).answered()).toBe(false);
    });

    test("counts every address of one IPv6 network together", async () => {
      await useFreeTries((n) => ask(WRONG, { from: `2001:db8:1:2::${n + 1}` }));

      const sameNetwork = await asking(WRONG, { from: "2001:db8:1:2:a:b:c:d" });
      const another = await asking(WRONG, { from: "2001:db8:1:3::1" });
      expect(sameNetwork.answered()).toBe(false);
      expect(another.answered()).toBe(true);
    });

    test("slows tries all the same when no connection names anyone", async () => {
      await useFreeTries(() => ask(WRONG, { from: null }));
      expect((await asking(WRONG, { from: null })).answered()).toBe(false);
    });

    test.each(["127.0.0.1", "::1", "::ffff:127.0.0.1"])(
      "never slows tries made on this machine itself, from %s",
      async (from) => {
        for (let n = 0; n < SLOWDOWN.freeTries * 4; n += 1) {
          await expectRefused(await ask(WRONG, { from }));
        }
        expect((await ask(PASSCODE, { from })).status).toBe(200);
      },
    );

    test.each([
      // Straight from the other end of the connection.
      ["203.0.113.7", undefined, "203.0.113.7"],
      ["::ffff:203.0.113.7", undefined, "203.0.113.7"],
      ["::ffff:cb00:7107", undefined, "203.0.113.7"],
      ["203.0.113.7", "198.51.100.1", "203.0.113.7"],
      ["::ffff:203.0.113.7", "198.51.100.1", "203.0.113.7"],
      // From a proxy on this machine: the last address it added.
      ["127.0.0.1", "198.51.100.1", "198.51.100.1"],
      ["127.0.0.53", "198.51.100.1", "198.51.100.1"],
      ["::1", "192.0.2.1, 198.51.100.1", "198.51.100.1"],
      ["::ffff:127.0.0.1", " 192.0.2.1 ,198.51.100.1 ", "198.51.100.1"],
      ["127.0.0.1", "::ffff:198.51.100.1", "198.51.100.1"],
      ["127.0.0.1", "2001:db8:1:2:3:4:5:6", "2001:db8:1:2"],
      // Made on this machine itself: not counted.
      ["127.0.0.1", undefined, null],
      ["::1", undefined, null],
      ["::ffff:127.0.0.1", "", null],
      // From a proxy that names nobody readable: all counted as one.
      ["127.0.0.1", "198.51.100.1, unknown", "unknown"],
      ["127.0.0.1", "198.51.100.1:4433", "unknown"],
      ["::1", " ", "unknown"],
      // The first half of an IPv6 address, however it is written.
      ["2001:db8:1:2:3:4:5:6", undefined, "2001:db8:1:2"],
      ["2001:0DB8:0001:0002::9", undefined, "2001:db8:1:2"],
      ["2001:db8::1", undefined, "2001:db8:0:0"],
      ["2001:db8:1:2:3:4:5::", undefined, "2001:db8:1:2"],
      ["::2001:db8:1:2:3", undefined, "0:0:0:2001"],
      ["::", undefined, "0:0:0:0"],
      ["fe80::1%en0", undefined, "fe80:0:0:0"],
      ["64:ff9b::192.0.2.1", undefined, "64:ff9b:0:0"],
      ["2001:db8:1:2:3:4:192.0.2.1", undefined, "2001:db8:1:2"],
      // Nothing to go by.
      [undefined, "198.51.100.1", "unknown"],
      ["a pipe", "198.51.100.1", "unknown"],
    ])(
      "a request from %s, forwarded for %s, is counted as %s",
      (peer, forwardedFor, whose) => {
        expect(addressOf(peer, forwardedFor)).toBe(whose);
      },
    );
  });
});

// ---------------------------------------------------------------------------
// The whole server: every kind of request the page makes
// ---------------------------------------------------------------------------

describe("the whole server", () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer();
  }, 120_000);
  afterAll(() => server.stop());

  // Every request in the harness comes from this machine, as it will from
  // Caddy. Each test asks as an address of its own, so that one test's wrong
  // tries are never another's.
  let addresses = 0;
  const someone = (): string => `203.0.113.${(addresses += 1)}`;

  /** Asks as the page does, for someone at `from`. */
  function ask(
    path: string,
    from: string,
    init: RequestInit & { passcode?: string | null } = {},
  ): Promise<Response> {
    return server.fetch(path, {
      ...init,
      headers: { "X-Forwarded-For": from },
    });
  }

  /** The answer's status and body, with a stream that would stay open closed. */
  async function answer(
    asked: Promise<Response>,
  ): Promise<{ status: number; body: string; cors: string | null }> {
    const response = await asked;
    const cors = response.headers.get("Access-Control-Allow-Origin");
    if (response.status !== errorStatus.unauthorized) {
      // What is behind the check is another ticket's, and may never end.
      await response.body?.cancel();
      return { status: response.status, body: "", cors };
    }
    return { status: response.status, body: await response.text(), cors };
  }

  const refused = () => ({
    status: errorStatus.unauthorized,
    body: UNAUTHORIZED,
    // Without it the browser reports a network error, and the page would
    // show "offline" where it should show "private".
    cors: server.config.siteOrigin,
  });

  const REQUESTS = [
    ["a JSON route", routes.channels],
    ["the event stream", routes.events],
    ["a playlist", `${routes.hls}/7.1/index.m3u8`],
    ["a segment", `${routes.hls}/7.1/segment-00042.ts`],
  ] as const;

  describe.each(REQUESTS)("%s", (_, path) => {
    test("is refused without a passcode", async () => {
      expect(await answer(ask(path, someone(), { passcode: null }))).toEqual(
        refused(),
      );
    });

    test("is refused with a wrong passcode, in the header or in the query", async () => {
      const from = someone();
      expect(await answer(ask(path, from, { passcode: WRONG }))).toEqual(
        refused(),
      );
      expect(
        await answer(
          ask(withPasscodeQuery(path, WRONG), from, { passcode: null }),
        ),
      ).toEqual(refused());
    });

    test("is let through with the passcode, in the header or in the query", async () => {
      const from = someone();
      const byHeader = await answer(ask(path, from));
      const byQuery = await answer(
        ask(withPasscodeQuery(path, TEST_PASSCODE), from, { passcode: null }),
      );
      // What it then gets is its own ticket's to say.
      expect(byHeader.status).not.toBe(errorStatus.unauthorized);
      expect(byQuery.status).not.toBe(errorStatus.unauthorized);
    });
  });

  test.each([
    ["POST", routes.watch],
    ["POST", routes.heartbeat],
    ["POST", routes.leave],
    ["GET", routes.guide],
    ["GET", "/nothing-here"],
    ["DELETE", routes.channels],
  ])(
    "%s %s is refused without the passcode, and with a wrong one",
    async (method, path) => {
      const from = someone();
      for (const passcode of [null, WRONG]) {
        expect(await answer(ask(path, from, { method, passcode }))).toEqual(
          refused(),
        );
      }
    },
  );

  test("the logs never hold a passcode, right or wrong, or who asked", async () => {
    const from = someone();
    for (const [, path] of REQUESTS) {
      await answer(ask(path, from));
      await answer(
        ask(withPasscodeQuery(path, TEST_PASSCODE), from, { passcode: null }),
      );
    }
    await answer(ask(routes.channels, from, { passcode: WRONG }));
    await answer(
      ask(withPasscodeQuery(routes.events, WRONG), from, { passcode: null }),
    );

    // Every one of them was logged, by its path alone.
    expect(server.logs.join("\n")).toContain(`"path":"${routes.events}"`);
    const all = server.logs.join("\n").toLowerCase();
    for (const secret of [
      TEST_PASSCODE,
      encodeURIComponent(TEST_PASSCODE),
      WRONG,
      encodeURIComponent(WRONG),
      "passcode=",
      "bearer",
      from,
      "203.0.113.",
    ]) {
      expect(all).not.toContain(secret.toLowerCase());
    }
  });

  test("slows repeated wrong tries on the server's own clock", async () => {
    const from = someone();
    const wrongTry = () =>
      answer(ask(routes.channels, from, { passcode: WRONG }));
    await useFreeTries(wrongTry);

    const slowed = watch(wrongTry());
    // Long enough for an answer that was not being held back to arrive.
    await sleep(150);
    expect(slowed.answered()).toBe(false);
    // The passcode itself is not kept waiting meanwhile.
    expect((await answer(ask(routes.channels, from))).status).not.toBe(
      errorStatus.unauthorized,
    );

    // Moved until it answers, in case the server had yet to start the wait.
    await expect
      .poll(() => {
        server.clock.advance(SLOWDOWN.firstWaitMs);
        return slowed.answered();
      })
      .toBe(true);
    // Late, and still the refusal the page reads as "private".
    expect(await slowed.asked).toEqual(refused());
  });

  test("hanging up does not make room for the next try", async () => {
    const from = someone();
    await useFreeTries(() =>
      answer(ask(routes.channels, from, { passcode: WRONG })),
    );
    const gaveUp = new AbortController();
    const hungUp = Array.from({ length: SLOWDOWN.waitingPerAddress }, () =>
      ask(routes.channels, from, {
        passcode: WRONG,
        signal: gaveUp.signal,
      }).catch((error: unknown) => error),
    );
    // Once all of them are waiting, even the passcode is refused.
    await expect
      .poll(async () => (await answer(ask(routes.channels, from))).status)
      .toBe(errorStatus.unauthorized);
    const logged = server.logs.length;
    gaveUp.abort();
    await Promise.all(hungUp);
    // Long enough for the server to have noticed that they went.
    await sleep(150);

    // Their places are still taken.
    expect(await answer(ask(routes.channels, from))).toEqual(refused());

    server.clock.advance(SLOWDOWN.longestWaitMs);
    // Refusing someone who has gone is not an error: each is logged as the
    // refusal it is, beside the one just above.
    const since = (): string[] => server.logs.slice(logged);
    await expect
      .poll(() => since().filter((line) => line.includes('"status":401')))
      .toHaveLength(1 + SLOWDOWN.waitingPerAddress);
    expect(since().join("\n")).not.toContain("request_failed");

    expect((await answer(ask(routes.channels, from))).status).not.toBe(
      errorStatus.unauthorized,
    );
  });
});

describe("after a restart with another passcode", () => {
  test("every old link is refused", async () => {
    // The passcode the server above takes, as it is in every link so far.
    const old = TEST_PASSCODE;
    const restarted = await startTestServer({
      config: { passcode: "the new passcode" },
    });
    try {
      for (const asked of [
        restarted.fetch(routes.channels, { passcode: old }),
        restarted.fetch(withPasscodeQuery(routes.channels, old), {
          passcode: null,
        }),
      ]) {
        const response = await asked;
        expect(response.status).toBe(errorStatus.unauthorized);
        expect(await response.text()).toBe(UNAUTHORIZED);
      }
      const renewed = await restarted.fetch("/nothing-here");
      expect(renewed.status).not.toBe(errorStatus.unauthorized);
    } finally {
      await restarted.stop();
    }
  }, 120_000);
});
