import { PASSCODE_QUERY } from "@discord-tv/shared";

/** What a secret is replaced with, as the server's logger writes it. */
export const REDACTED = "[redacted]";

/** Names whose value is a secret, in a query as well as a key. */
const SECRET_NAMES = [PASSCODE_QUERY, "DeviceAuth"].join("|");
/**
 * `passcode=…` in a query or a fragment, the way the server's logger finds
 * it (`server/runtime.ts`). The "=" may itself be percent-encoded, once or
 * twice, in an address written into another one. The value stops where the
 * next parameter starts, at white space, at a double quote, or at a
 * backslash, so a value inside JSON loses nothing around it. A passcode may
 * hold a single quote, which `encodeURIComponent` leaves as it is, so the
 * value goes on past one.
 */
const SECRET_IN_TEXT = new RegExp(
  `(${SECRET_NAMES})(=|%3D|%253D)[^&\\s"<>\\\\]*`,
  "gi",
);
const SECRET_IN_HEADER = /\bBearer +[^\s"\\]+/gi;
/** A key whose value is a secret whatever it holds. */
const SECRET_KEY = new RegExp(`^(${SECRET_NAMES}|authorization)$`, "i");

/** The text with every passcode in it blanked. */
export function scrubText(text: string): string {
  return text
    .replace(SECRET_IN_TEXT, `$1$2${REDACTED}`)
    .replace(SECRET_IN_HEADER, `Bearer ${REDACTED}`);
}

/**
 * A copy of what is about to be sent with every passcode blanked: in any
 * string, however deep, and as the value of a key named for it, in an object
 * or as a `[name, value]` pair, as Sentry writes a query it has split up.
 * An error becomes its name, message and stack, as Sentry would write it
 * later on. Other objects that are not plain ones or arrays are kept as they
 * are.
 */
export function scrub<T>(value: T): T {
  return scrubAny(value, new WeakMap()) as T;
}

function scrubAny(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (typeof value === "string") return scrubText(value);
  if (typeof value !== "object" || value === null) return value;
  if (value instanceof Error) {
    const { name, message, stack } = value;
    return scrubAny({ name, message, stack }, seen);
  }
  const done = seen.get(value);
  if (done !== undefined) return done;
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    const name: unknown = value[0];
    const isSecretPair =
      value.length === 2 && typeof name === "string" && SECRET_KEY.test(name);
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
    copy[key] = SECRET_KEY.test(key) ? REDACTED : scrubAny(item, seen);
  }
  return copy;
}
