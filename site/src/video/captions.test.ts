import { expect, test, vi } from "vitest";
import { captionLine, watchCaptions } from "./captions";
import { fakeVideo, row } from "./testing";

function watching(wanted: string | null = "cc1", drawnByBrowser = false) {
  const fake = fakeVideo();
  const onChange = vi.fn();
  const captions = watchCaptions(fake.video, {
    wanted,
    drawnByBrowser,
    onChange,
  });
  return { ...fake, captions, onChange };
}

test("a caption of one row is that row", () => {
  expect(captionLine(["and he takes it"], [])).toBe("and he takes it");
});

test("rows that pop on together read as one line", () => {
  expect(captionLine(["I'm not sure that's", "what he meant."], [])).toBe(
    "I'm not sure that's what he meant.",
  );
});

test("rows that rolled up are left out, so only the new row shows", () => {
  const before = ["AND HE TAKES IT", "ALL THE WAY"];
  const after = ["AND HE TAKES IT", "ALL THE WAY", "TO THE FORTY"];

  expect(captionLine(after, before)).toBe("TO THE FORTY");
});

test("the bottom row shows even when it repeats the one before", () => {
  expect(captionLine(["YEAH.", "YEAH."], ["OH.", "YEAH."])).toBe("YEAH.");
});

test("reads the chosen track's rows from the top, whatever order they arrive in", () => {
  const { captions, textTracks } = watching();
  const cc1 = textTracks.add("CC1");

  cc1.show(row(15, "  what he   meant. "), row(14, "I'm not sure that's"));

  expect(captions.line()).toBe("I'm not sure that's what he meant.");
});

test("follows live captions one row at a time", () => {
  const { captions, textTracks } = watching();
  const cc1 = textTracks.add("CC1");

  cc1.show(row(15, "AND HE TAKES IT"));
  expect(captions.line()).toBe("AND HE TAKES IT");

  cc1.show(row(14, "AND HE TAKES IT"), row(15, "ALL THE WAY"));
  expect(captions.line()).toBe("ALL THE WAY");

  cc1.show(
    row(13, "AND HE TAKES IT"),
    row(14, "ALL THE WAY"),
    row(15, "TO THE FORTY"),
  );
  expect(captions.line()).toBe("TO THE FORTY");
});

test("the line goes when the caption does, and a later caption starts afresh", () => {
  const { captions, textTracks, onChange } = watching();
  const cc1 = textTracks.add("CC1");
  cc1.show(row(14, "ONE"), row(15, "TWO"));
  onChange.mockClear();

  cc1.show();
  expect(captions.line()).toBeNull();
  expect(onChange).toHaveBeenCalledOnce();

  cc1.show(row(14, "ONE"), row(15, "TWO"));
  expect(captions.line()).toBe("ONE TWO");
});

test("says nothing when the same rows are reported again", () => {
  const { captions, textTracks, onChange } = watching();
  const cc1 = textTracks.add("CC1");
  cc1.show(row(14, "ONE"), row(15, "TWO"));
  onChange.mockClear();

  cc1.show(row(14, "ONE"), row(15, "TWO"));

  expect(captions.line()).toBe("ONE TWO");
  expect(onChange).not.toHaveBeenCalled();
});

test("ignores a track that is not the chosen one", () => {
  const { captions, textTracks } = watching("cc1");
  textTracks.add("CC1");

  textTracks.add("CC3").show(row(15, "EN ESPAÑOL"));

  expect(captions.line()).toBeNull();
  captions.choose("cc3");
  expect(captions.line()).toBe("EN ESPAÑOL");
  expect(captions.current()).toBe("cc3");
});

test("has no track in use until the stream carries the chosen one", () => {
  const { captions, textTracks } = watching("cc1");
  expect(captions.current()).toBeNull();
  expect(captions.tracks()).toEqual([]);

  textTracks.add("CC1");

  expect(captions.current()).toBe("cc1");
  expect(captions.tracks()).toEqual([
    { id: "cc1", label: "CC1", language: null },
  ]);
});

test("keeps every track hidden while the page draws the caption", () => {
  const { textTracks } = watching("cc1");
  const cc1 = textTracks.add("CC1");
  const cc3 = textTracks.add("CC3");
  expect([cc1.mode, cc3.mode]).toEqual(["hidden", "hidden"]);

  // Chrome turns a second caption track on by itself.
  textTracks.browserShows(cc3);

  expect(cc3.mode).toBe("hidden");
});

test("has the browser draw the chosen track where the page cannot", () => {
  const { captions, textTracks } = watching("cc1");
  const cc1 = textTracks.add("CC1");
  const cc3 = textTracks.add("CC3");
  cc1.show(row(15, "HELLO"));

  captions.setDrawnByBrowser(true);
  expect([cc1.mode, cc3.mode]).toEqual(["showing", "hidden"]);
  expect(captions.line()).toBeNull();

  captions.setDrawnByBrowser(false);
  expect(cc1.mode).toBe("hidden");
  expect(captions.line()).toBe("HELLO");
});

test("the browser draws nothing while captions are off", () => {
  const { textTracks } = watching(null, true);

  const cc1 = textTracks.add("CC1");
  textTracks.browserShows(cc1);

  expect(cc1.mode).toBe("hidden");
});

test("stops listening when stopped", () => {
  const { captions, textTracks, onChange } = watching();
  const cc1 = textTracks.add("CC1");
  onChange.mockClear();

  captions.stop();
  cc1.show(row(15, "HELLO"));
  textTracks.add("CC3");
  textTracks.browserShows(cc1);

  expect(onChange).not.toHaveBeenCalled();
  expect(cc1.mode).toBe("showing");
});
