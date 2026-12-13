import { describe, expect, test } from "vitest";
import { REDACTED, scrub, scrubText } from "./scrub";

describe("scrubText", () => {
  test.each([
    [
      "https://home.example/hls/7.1/index.m3u8?passcode=hunter2",
      `https://home.example/hls/7.1/index.m3u8?passcode=${REDACTED}`,
    ],
    [
      "https://tv.example/?a=1&passcode=hunter2&b=2#c",
      `https://tv.example/?a=1&passcode=${REDACTED}&b=2#c`,
    ],
    [
      "https://tv.example/#passcode=hunter2",
      `https://tv.example/#passcode=${REDACTED}`,
    ],
    [
      "https://tv.example/#a=1&passcode=hunter2",
      `https://tv.example/#a=1&passcode=${REDACTED}`,
    ],
    // Percent-encoded, as in an address written into another one.
    ["next=%2F%3Fpasscode%3Dhunter2", `next=%2F%3Fpasscode%3D${REDACTED}`],
    ["next%3Dpasscode%253Dhunter2", `next%3Dpasscode%253D${REDACTED}`],
    ["?PASSCODE=hunter2", `?PASSCODE=${REDACTED}`],
    ["Authorization: Bearer hunter2", `Authorization: Bearer ${REDACTED}`],
    ["?DeviceAuth=abc123", `?DeviceAuth=${REDACTED}`],
  ])("blanks the passcode in %s", (text, scrubbed) => {
    expect(scrubText(text)).toBe(scrubbed);
  });

  test("keeps what is around the passcode in JSON and escaped text", () => {
    expect(scrubText(`{"url":"/x?passcode=hunter2","n":1}`)).toBe(
      `{"url":"/x?passcode=${REDACTED}","n":1}`,
    );
    expect(scrubText(`"/x?passcode=hunter2\\""`)).toBe(
      `"/x?passcode=${REDACTED}\\""`,
    );
  });

  test("blanks all of a passcode with a single quote in it", () => {
    expect(scrubText("/#passcode=don't-tell")).toBe(`/#passcode=${REDACTED}`);
    expect(scrubText("Bearer don't-tell")).toBe(`Bearer ${REDACTED}`);
  });

  test("leaves text without a passcode as it is", () => {
    const text = "Failed to fetch (tv-home.example) at /channels?when=now";
    expect(scrubText(text)).toBe(text);
  });
});

describe("scrub", () => {
  test("blanks the passcode at any depth, and keys named for it", () => {
    const event = {
      message: "GET /logos/a.png?passcode=hunter2 failed",
      request: {
        url: "https://tv.example/#passcode=hunter2",
        query_string: [
          ["a", "1"],
          ["passcode", "hunter2"],
        ],
        headers: { Authorization: "hunter2", Accept: "*/*" },
      },
      breadcrumbs: [{ data: { url: "/events?passcode=hunter2", passcode: 7 } }],
      extra: { count: 3, ok: true, none: null, gone: undefined },
    };

    const scrubbed = scrub(event);

    expect(JSON.stringify(scrubbed)).not.toContain("hunter2");
    expect(scrubbed.request.query_string).toEqual([
      ["a", "1"],
      ["passcode", REDACTED],
    ]);
    expect(scrubbed.request.headers).toEqual({
      Authorization: REDACTED,
      Accept: "*/*",
    });
    expect(scrubbed.breadcrumbs[0]?.data.passcode).toBe(REDACTED);
    expect(scrubbed.extra).toEqual(event.extra);
  });

  test("leaves what it was given as it was", () => {
    const event = { url: "/?passcode=hunter2" };
    scrub(event);
    expect(event.url).toBe("/?passcode=hunter2");
  });

  test("copes with an object that holds itself", () => {
    const event: Record<string, unknown> = { url: "/?passcode=hunter2" };
    event.self = event;

    const scrubbed = scrub(event);

    expect(scrubbed.url).toBe(`/?passcode=${REDACTED}`);
    expect(scrubbed.self).toBe(scrubbed);
  });

  test("writes an error out, so that its message can be blanked", () => {
    const error = new TypeError("GET /hls/x.ts?passcode=hunter2 failed");

    const scrubbed = scrub({ arguments: [error] }).arguments[0];

    expect(scrubbed).toMatchObject({
      name: "TypeError",
      message: `GET /hls/x.ts?passcode=${REDACTED} failed`,
    });
    expect(JSON.stringify(scrubbed)).not.toContain("hunter2");
  });

  test("keeps other objects that are not plain as they are", () => {
    const when = new Date(0);
    expect(scrub({ when }).when).toBe(when);
  });
});
