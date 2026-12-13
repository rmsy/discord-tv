// Reports the home server's errors, the traces of the requests pages make,
// and its warnings, errors and a few other log lines to Sentry: project
// discord-tv-server in the moore-media organization (issue 414).
//
// Node loads this file before the server, with `--import`, so that Sentry
// wraps Hono, Node's HTTP server and `fetch` before anything uses them:
//
//     node --import tsx --import ./instrument.ts index.ts
//
// `pnpm start` and ops/start-server.sh both do. Without SENTRY_DSN, or with
// one that is wrong, nothing is started and nothing is sent: tests, CI, the
// end to end tests and the dev Mac report nothing unless it is set.
//
// Nothing about a viewer is sent: no address, no browser, no headers, no
// cookies, no bodies. The passcode and `DeviceAuth` are blanked everywhere
// before anything leaves, the way the log blanks them (`server/runtime.ts`).
import { PASSCODE_QUERY, routes } from "@discord-tv/shared";
import * as Sentry from "@sentry/node";
import { isSentryDsn } from "./config";
import {
  copyLogsTo,
  errorFields,
  isSecretField,
  redactText,
  REDACTED,
  type LogFields,
  type LogLevel,
} from "./runtime";
import { readVersion } from "./version";

type Options = Sentry.NodeOptions;
type SamplingContext = Parameters<NonNullable<Options["tracesSampler"]>>[0];

// ---------------------------------------------------------------------------
// Traces
// ---------------------------------------------------------------------------

const isUnder = (path: string, prefix: string): boolean =>
  path === prefix || path.startsWith(`${prefix}/`);

/**
 * The share of requests to `path` that are traced. A page asks for a
 * playlist or a segment every second or so, and a logo for every channel
 * it shows, which would use most of the organization's spans for the month
 * by themselves. The event stream stays open for hours. A heartbeat comes
 * every 10 seconds from every page.
 */
export function traceShare(path: string): number {
  if (
    path === routes.events ||
    isUnder(path, routes.hls) ||
    isUnder(path, routes.logos)
  ) {
    return 0;
  }
  if (path === routes.heartbeat) return 0.1;
  return 1;
}

/**
 * Decides whether a trace starts. Only a request from a page starts one,
 * kept by `traceShare` unless the page's own trace has already decided.
 * The server's own work, such as asking the device for its tuners every
 * two seconds, starts none: since SDK 11 a `fetch` made outside a request
 * would start a trace of its own.
 */
export function sampleTrace(context: SamplingContext): number {
  const { attributes } = context;
  const path = attributes["url.path"];
  if (attributes["sentry.op"] !== "http.server" || typeof path !== "string") {
    return 0;
  }
  const share = traceShare(path);
  return share === 0 ? 0 : context.inheritOrSampleWith(share);
}

// ---------------------------------------------------------------------------
// Scrubbing
// ---------------------------------------------------------------------------

/**
 * A copy of `value` with every passcode, `DeviceAuth` and bearer token
 * blanked: in any string, however deep, and as the value of a key named for
 * one, in an object or as a `[name, value]` pair, as Sentry writes a query
 * it has split up. An error is written as the log writes it. Objects
 * that are not plain ones or arrays are kept as they are.
 */
export function scrub<T>(value: T): T {
  return scrubAny(value, new WeakMap()) as T;
}

function scrubAny(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (typeof value === "string") return redactText(value);
  if (typeof value !== "object" || value === null) return value;
  const done = seen.get(value);
  if (done !== undefined) return done;
  if (value instanceof Error) {
    // Its cause may lead back to it.
    const copy: Record<string, unknown> = {};
    seen.set(value, copy);
    return Object.assign(copy, scrubAny(errorFields(value), seen));
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    const name: unknown = value[0];
    const isSecretPair =
      value.length === 2 && typeof name === "string" && isSecretField(name);
    value.forEach((item, at) => {
      copy.push(isSecretPair && at === 1 ? REDACTED : scrubAny(item, seen));
    });
    return copy;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) {
    copy[key] = isSecretField(key) ? REDACTED : scrubAny(item, seen);
  }
  return copy;
}

/**
 * The viewer's browser, which Sentry puts on the span of every request
 * whatever `dataCollection` says.
 */
const USER_AGENT = "user_agent.original";

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------

/**
 * The `info` lines Sentry also gets, besides every warning and error: the
 * server starting, a channel going on and off, and a guide download.
 */
const COPIED_INFO = new Set([
  "listening",
  "transcode_started",
  "transcode_stopped",
  "guide_downloaded",
]);

type LogAttribute = string | number | boolean;

/** Sentry takes a log line's fields only as strings, numbers and Booleans. */
function asAttributes(fields: LogFields): Record<string, LogAttribute> {
  const attributes: Record<string, LogAttribute> = {};
  for (const [name, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    attributes[name] =
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
        ? value
        : JSON.stringify(value);
  }
  return attributes;
}

/** Sends a line the server's log wrote, already redacted, to Sentry. */
export function copyLog(
  level: LogLevel,
  event: string,
  fields: LogFields,
): void {
  if (level === "info" && !COPIED_INFO.has(event)) return;
  Sentry.logger[level](event, asAttributes(fields));
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

/**
 * Everything `Sentry.init` is given.
 *
 * @param release The commit the server runs, as `Home-Server-Version` says.
 */
export function sentryOptions(dsn: string, release: string | null): Options {
  return {
    dsn,
    release: release ?? undefined,
    environment: "production",
    // Not the Mac's own name.
    serverName: "home-server",
    tracesSampler: sampleTrace,
    integrations: [
      // Sentry's default only warns, which would keep a server running after
      // an unhandled rejection that Node would have stopped it for, and
      // launchd would have started it again. This reports it, then stops.
      Sentry.onUnhandledRejectionIntegration({ mode: "strict" }),
    ],
    // Hono's own default stays: an error answered with a 3xx or 4xx, such
    // as a wrong passcode, is not reported.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      // DeviceAuth is in Sentry's own list, which blanks anything with "auth".
      urlQueryParams: { deny: [PASSCODE_QUERY] },
      // A function's variables can hold the passcode it checks.
      stackFrameVariables: false,
    },
    // A second guard behind dataCollection, which already collects none of
    // what is deleted here.
    beforeSend(event) {
      const scrubbed = scrub(event);
      delete scrubbed.user;
      if (scrubbed.request) {
        delete scrubbed.request.headers;
        delete scrubbed.request.cookies;
        delete scrubbed.request.env;
        delete scrubbed.request.data;
      }
      return scrubbed;
    },
    beforeBreadcrumb: (breadcrumb) => scrub(breadcrumb),
    beforeSendSpan(span) {
      const scrubbed = scrub(span);
      delete scrubbed.attributes[USER_AGENT];
      return scrubbed;
    },
    beforeSendLog: (log) => scrub(log),
  };
}

/**
 * Starts Sentry when `env` has a right SENTRY_DSN, and sends it a copy of
 * the server's log lines from then on. Resolves to whether it started.
 * `server/config.ts` says what is wrong with a DSN that is not right.
 */
export async function startMonitoring(
  env: Readonly<Record<string, string | undefined>>,
): Promise<boolean> {
  const dsn = env.SENTRY_DSN;
  if (!dsn || !isSentryDsn(dsn)) return false;
  Sentry.init(sentryOptions(dsn, await readVersion()));
  copyLogsTo(copyLog);
  return true;
}

/**
 * Sends Sentry what it still holds: the log lines it sends every 5 seconds
 * and the spans it sends in batches. Sentry would send them itself as Node
 * runs out of work, but not when the server ends with `process.exit()`, as
 * it does once it has stopped (issue 420). It waits up to `timeoutMs` for
 * Sentry to finish what it is doing, then up to `timeoutMs` again to send.
 * Resolves at once when Sentry was not started, and never rejects.
 */
export async function flushMonitoring(timeoutMs: number): Promise<void> {
  await Sentry.flush(timeoutMs);
}

// Tests import this file too. They have no SENTRY_DSN, so nothing starts.
await startMonitoring(process.env);
