import { describe, expect, test } from "vitest";
import {
  PASSCODE_QUERY,
  passcodeHeaders,
  passcodeSchema,
  readPasscode,
  withPasscodeQuery,
} from "./access";

// What a server's URL parser hands over for the passcode parameter.
function queryValue(url: string): string | undefined {
  const [, value] = url.split(`${PASSCODE_QUERY}=`);
  return value === undefined ? undefined : decodeURIComponent(value);
}

const passcodes = ["tacos", "pizza party", "50% off & more?", "contraseña 📺"];

describe("the passcode survives both ways of sending it", () => {
  test.each(passcodes)("%s in the header", (passcode) => {
    const { Authorization } = passcodeHeaders(passcode);
    expect(readPasscode(Authorization, undefined)).toBe(passcode);
  });

  test.each(passcodes)("%s in the query", (passcode) => {
    const url = withPasscodeQuery("https://home.example/events", passcode);
    expect(readPasscode(undefined, queryValue(url))).toBe(passcode);
  });

  test.each(passcodes)("%s leaves the header plain ASCII", (passcode) => {
    expect(passcodeHeaders(passcode).Authorization).toMatch(/^[\x21-\x7e ]+$/);
  });
});

describe("withPasscodeQuery", () => {
  test("starts a query on an address that has none", () => {
    expect(withPasscodeQuery("/hls/7.1/index.m3u8", "tacos")).toBe(
      "/hls/7.1/index.m3u8?passcode=tacos",
    );
  });

  test("keeps the passcode ahead of a fragment, so it is sent", () => {
    expect(withPasscodeQuery("/hls/7.1/index.m3u8#t=5", "tacos")).toBe(
      "/hls/7.1/index.m3u8?passcode=tacos#t=5",
    );
  });

  test("adds to a query that is already there", () => {
    expect(withPasscodeQuery("/guide?from=1&to=2", "tacos")).toBe(
      "/guide?from=1&to=2&passcode=tacos",
    );
  });
});

describe("readPasscode", () => {
  test("checks the header when a request carries both", () => {
    expect(readPasscode("Bearer right", "wrong")).toBe("right");
  });

  test("falls back to the query", () => {
    expect(readPasscode(null, "tacos")).toBe("tacos");
  });

  test("accepts any letter case for the scheme", () => {
    expect(readPasscode("bearer tacos", null)).toBe("tacos");
  });

  test.each([
    ["nothing at all", undefined, undefined],
    ["an empty query value", undefined, ""],
    ["a header that is not a passcode", "Bearer %E0%A4%A", undefined],
  ])("finds no passcode in %s", (_case, authorization, query) => {
    expect(readPasscode(authorization, query)).toBeNull();
  });

  test("ignores a header of another scheme", () => {
    expect(readPasscode("Basic dXNlcjpwYXNz", "tacos")).toBe("tacos");
  });
});

test("a passcode cannot be empty", () => {
  expect(passcodeSchema.safeParse("").success).toBe(false);
  expect(passcodeSchema.safeParse("tacos").success).toBe(true);
});
