// The passcode check in front of every route, HLS files included (A2).
//
// The link's passcode is the only way in, and the only thing checked: there
// are no accounts and no sessions here (A5). A refusal always has the same
// shape, whatever was wrong, and never repeats what was sent.
//
// Wrong tries from one address are slowed, so the passcode cannot be found by
// trying them all. To tell addresses apart, an address is kept in memory from
// its first wrong try until it has made none for fifteen minutes, and is
// dropped at the first request after that. It is never written anywhere or
// logged, and the address of a request that carries the right passcode is
// not kept at all.
import { createHash, timingSafeEqual } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import type { HttpBindings } from "@hono/node-server";
import {
  errorStatus,
  PASSCODE_QUERY,
  readPasscode,
  type ErrorResponse,
  type Timestamp,
} from "@discord-tv/shared";
import type { MiddlewareHandler } from "hono";
import {
  convertIPv4BinaryToString,
  convertIPv4MappedIPv6ToIPv4,
  convertIPv6ToBinary,
  isIPv4MappedIPv6,
} from "hono/utils/ipaddr";
import type { Config } from "../config";
import type { Runtime } from "../runtime";

/** How wrong tries from one address are slowed. */
export const SLOWDOWN = {
  /**
   * Wrong tries that are refused at once. A friend whose link is old makes a
   * few as the page opens, and sees "private" straight away.
   */
  freeTries: 5,
  /** The wait before the next wrong try is refused. It doubles each time. */
  firstWaitMs: 1000,
  /**
   * Half of the 10 seconds after which the page stops waiting and shows
   * "offline": a refusal that comes late must still read as "private", on a
   * slow connection too.
   */
  longestWaitMs: 5000,
  /** How many wrong tries from one address can be waiting at once. */
  waitingPerAddress: 4,
  /** The same for every address together. Each one holds a connection open. */
  waitingInAll: 64,
  /** An address that makes no wrong try for this long starts afresh. */
  forgetAfterMs: 15 * 60 * 1000,
  /** How many addresses are remembered. Past it the quietest is forgotten. */
  addresses: 10_000,
} as const;

/** What one address has done lately. */
interface WrongTries {
  count: number;
  lastAt: Timestamp;
  /** How many of them are waiting to be refused right now. */
  waiting: number;
}

/** Hashed, so the comparison takes the same time whatever was sent. */
const digest = (passcode: string): Buffer =>
  createHash("sha256").update(passcode).digest();

/** The wait before wrong try number `count` from one address is refused. */
function waitMs(count: number): number {
  const doublings = count - SLOWDOWN.freeTries - 1;
  if (doublings < 0) return 0;
  return Math.min(
    SLOWDOWN.longestWaitMs,
    SLOWDOWN.firstWaitMs * 2 ** doublings,
  );
}

/**
 * What stands for an address when counting tries: an IPv4 address itself, or
 * the first half of an IPv6 address, because a home is given the whole of
 * the second half to choose from. Null when it is not an address.
 */
function network(address: string): string | null {
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return null;
  const bits = convertIPv6ToBinary(address.replace(/%.*$/, ""));
  // How an IPv4 address looks on a socket that also takes IPv6.
  if (isIPv4MappedIPv6(bits)) {
    return convertIPv4BinaryToString(convertIPv4MappedIPv6ToIPv4(bits));
  }
  return [112n, 96n, 80n, 64n]
    .map((shift) => ((bits >> shift) & 0xffffn).toString(16))
    .join(":");
}

const isLoopback = (address: string): boolean =>
  address === "::1" || (network(address)?.startsWith("127.") ?? false);

/**
 * Whose tries a request's are counted with, or null when they are not
 * counted at all.
 *
 * Behind Caddy every request arrives from this Mac itself, and Caddy names
 * who really asked in `X-Forwarded-For`. It writes the header itself and
 * ignores one that was sent to it, so its last entry can be believed. From
 * any other machine the header could say anything, and is not read.
 *
 * A request from this Mac with no such header was made on this Mac: the
 * site in development, or the end to end tests. Those are not slowed,
 * because they would all count as one and hold each other up. A header that
 * names nobody readable is some other proxy's, and all of its requests are
 * counted as one rather than not at all.
 *
 * @param peer The other end of the connection, as the socket names it.
 * @param forwardedFor The `X-Forwarded-For` header as it arrived.
 */
export function addressOf(
  peer: string | undefined,
  forwardedFor: string | undefined,
): string | null {
  if (peer === undefined) return "unknown";
  if (!isLoopback(peer)) return network(peer) ?? "unknown";
  if (!forwardedFor) return null;
  return network(forwardedFor.split(",").at(-1)?.trim() ?? "") ?? "unknown";
}

/**
 * The check in front of every route. `app.ts` puts it behind CORS, so a
 * refusal carries the CORS headers and the page can tell "private" from
 * "offline" (A3).
 *
 * The passcode is accepted the two ways the contract gives, and it is the
 * one the server was started with: after a restart with another, every old
 * link is refused.
 *
 * A request with the right passcode is never kept waiting. The one time it
 * is refused is when its own address is past its free tries and as many
 * wrong tries are waiting as can wait, from that address or in all: then
 * nothing from that address is looked at.
 */
export const createAccessCheck = ({
  config,
  runtime: { clock },
}: {
  config: Pick<Config, "passcode">;
  runtime: Pick<Runtime, "clock">;
}): MiddlewareHandler => {
  const expected = digest(config.passcode);
  // In the order of each address's last wrong try, the quietest first.
  const wrongTries = new Map<string, WrongTries>();
  let waitingInAll = 0;

  return async (c, next) => {
    const refuse = (): Response =>
      c.json<ErrorResponse>(
        { error: "unauthorized" },
        errorStatus.unauthorized,
      );

    const passcode = readPasscode(
      c.req.header("Authorization"),
      c.req.query(PASSCODE_QUERY),
    );
    // Not a try at the passcode, so nothing is counted and nothing waits.
    if (passcode === null) return refuse();

    const right = (): boolean => timingSafeEqual(digest(passcode), expected);

    // `app.request` in a test has no connection behind it.
    const { incoming } = (c.env ?? {}) as Partial<HttpBindings>;
    const address = addressOf(
      incoming?.socket.remoteAddress,
      c.req.header("X-Forwarded-For"),
    );
    if (address === null) {
      if (!right()) return refuse();
      await next();
      return;
    }

    const now = clock.now();
    // Here and not on a timer, which would outlive the server's stop. While
    // anyone watches, a request comes every second or so.
    for (const [quietest, { lastAt }] of wrongTries) {
      if (now - lastAt < SLOWDOWN.forgetAfterMs) break;
      wrongTries.delete(quietest);
    }
    let tries = wrongTries.get(address);

    // An address past its free tries, with no room for one more to wait, is
    // refused without a look at what it sent. Answering a wrong try at once
    // here would let the tries go as fast as they can be sent.
    if (
      tries &&
      tries.count >= SLOWDOWN.freeTries &&
      (tries.waiting >= SLOWDOWN.waitingPerAddress ||
        waitingInAll >= SLOWDOWN.waitingInAll)
    ) {
      return refuse();
    }

    if (right()) {
      // The count stays: a friend watching from the same address must not
      // hand whoever is guessing there a fresh start with every request.
      await next();
      return;
    }

    tries ??= { count: 0, lastAt: now, waiting: 0 };
    tries.count += 1;
    tries.lastAt = now;
    // Set again so that it moves to the end, which keeps the order.
    wrongTries.delete(address);
    wrongTries.set(address, tries);
    if (wrongTries.size > SLOWDOWN.addresses) {
      const [quietest] = wrongTries.keys();
      if (quietest !== undefined) wrongTries.delete(quietest);
    }

    const wait = waitMs(tries.count);
    if (wait > 0) {
      tries.waiting += 1;
      waitingInAll += 1;
      // The whole wait, even if whoever asked hangs up: no answer within a
      // moment already says "wrong", and a place given back early would
      // let the next try in at once.
      await new Promise<void>((resolve) => clock.setTimeout(resolve, wait));
      tries.waiting -= 1;
      waitingInAll -= 1;
    }
    return refuse();
  };
};
