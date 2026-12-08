import { beforeEach, expect, test } from "vitest";
import { passcodeFromLink, takePasscode } from "./passcode";
import { browserMemory } from "./storage";
import { storeWithNoStorage } from "./testing";

const link = (address: string) => {
  const { search, hash } = new URL(address);
  return { search, hash };
};

beforeEach(() => {
  localStorage.clear();
});

test.each([
  ["the query", "https://tv.example/?passcode=opensesame", "opensesame"],
  ["the hash", "https://tv.example/#passcode=opensesame", "opensesame"],
  [
    "a query with other things in it",
    "https://tv.example/?from=discord&passcode=opensesame&x=1",
    "opensesame",
  ],
  [
    "a hash with other things in it",
    "https://tv.example/#x=1&passcode=opensesame",
    "opensesame",
  ],
  [
    "the query, encoded",
    "https://tv.example/?passcode=open%20sesame%2F1%26more",
    "open sesame/1&more",
  ],
  [
    "the hash, encoded",
    "https://tv.example/#passcode=open%20sesame%2F1%26more",
    "open sesame/1&more",
  ],
  [
    "a link with a plus in it, which stays a plus",
    "https://tv.example/?passcode=a+b",
    "a+b",
  ],
  [
    "a link pasted in without encoding",
    "https://tv.example/?passcode=aB+c/d==",
    "aB+c/d==",
  ],
  ["the same in the hash", "https://tv.example/#passcode=aB+c/d==", "aB+c/d=="],
  [
    "a link with a percent sign that encodes nothing",
    "https://tv.example/?passcode=100%sure",
    "100%sure",
  ],
  [
    "the query before the hash",
    "https://tv.example/?passcode=query#passcode=hash",
    "query",
  ],
  [
    "the hash when the query's is empty",
    "https://tv.example/?passcode=#passcode=hash",
    "hash",
  ],
])("reads the passcode from %s", (_where, address, passcode) => {
  expect(passcodeFromLink(link(address))).toBe(passcode);
});

test.each([
  "https://tv.example/",
  "https://tv.example/?passcode=",
  "https://tv.example/#passcode",
  "https://tv.example/?code=opensesame#opensesame",
])("%s carries no passcode", (address) => {
  expect(passcodeFromLink(link(address))).toBeNull();
});

test("a passcode in the link is kept for the next visit to the bare address", () => {
  const first = takePasscode(
    browserMemory(),
    link("https://tv.example/?passcode=opensesame"),
  );
  const next = takePasscode(browserMemory(), link("https://tv.example/"));

  expect(first).toBe("opensesame");
  expect(next).toBe("opensesame");
});

test("a new link replaces the passcode kept earlier", () => {
  takePasscode(browserMemory(), link("https://tv.example/#passcode=old"));

  const fromNewLink = takePasscode(
    browserMemory(),
    link("https://tv.example/#passcode=new"),
  );

  expect(fromNewLink).toBe("new");
  expect(takePasscode(browserMemory(), link("https://tv.example/"))).toBe(
    "new",
  );
});

test("with no passcode in the link or the browser there is none", () => {
  expect(takePasscode(browserMemory(), link("https://tv.example/"))).toBeNull();
});

test("reads the page's own address unless told otherwise", () => {
  history.replaceState(null, "", "/?passcode=fromthepage");

  expect(takePasscode(browserMemory())).toBe("fromthepage");

  history.replaceState(null, "", "/");
});

test("the link's passcode is still used when the browser cannot keep it", () => {
  const memory = browserMemory(storeWithNoStorage());

  expect(
    takePasscode(memory, link("https://tv.example/?passcode=opensesame")),
  ).toBe("opensesame");
  expect(takePasscode(memory, link("https://tv.example/"))).toBe("opensesame");
});
