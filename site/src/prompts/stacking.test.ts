import { expect, it } from "vitest";
import numberEntry from "./NumberEntry.module.css?raw";
import prompt from "./prompt.module.css?raw";

const zIndex = (css: string, rule: string) =>
  Number(new RegExp(`\\.${rule} \\{[^}]*z-index: (\\d+);`).exec(css)?.[1]);

// The shortcut sheet has no z-index, so it is behind all of these.
it("puts a prompt the page raises in front of the shortcut sheet", () => {
  expect(zIndex(prompt, "raised")).toBeGreaterThan(0);
});

it("puts the prompt that has to be answered in front of the others", () => {
  expect(zIndex(prompt, "asked")).toBeGreaterThan(zIndex(prompt, "raised"));
});

it("puts the digits in front of every prompt", () => {
  expect(zIndex(numberEntry, "entry")).toBeGreaterThan(zIndex(prompt, "asked"));
});
