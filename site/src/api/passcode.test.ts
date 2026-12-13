import { beforeEach, expect, test } from "vitest";
import { passcodeFromLink, takePasscode, type Page } from "./passcode";
import { browserMemory } from "./storage";
import { storeWithNoStorage } from "./testing";

const link = (address: string) => {
  const { search, hash } = new URL(address);
  return { search, hash };
};

/**
 * A page at the address, whose address bar shows where the page moves it,
 * and which keeps things in the test's storage unless given its own.
 */
const pageAt = (
  address: string,
  storage: () => Storage = () => localStorage,
) => {
  const url = new URL(address);
  return {
    location: url,
    history: {
      state: null,
      replaceState(_state, _unused, to) {
        // As a browser does, an address on another site is refused.
        const moved = new URL(String(to), url);
        if (moved.origin !== url.origin) throw new DOMException("No.");
        url.href = moved.href;
      },
    },
    get localStorage() {
      return storage();
    },
    address: () => url.href,
  } satisfies Page & { address: () => string };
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
    pageAt("https://tv.example/?passcode=opensesame"),
  );
  const next = takePasscode(browserMemory(), pageAt("https://tv.example/"));

  expect(first).toBe("opensesame");
  expect(next).toBe("opensesame");
});

test("a new link replaces the passcode kept earlier", () => {
  takePasscode(browserMemory(), pageAt("https://tv.example/#passcode=old"));

  const fromNewLink = takePasscode(
    browserMemory(),
    pageAt("https://tv.example/#passcode=new"),
  );

  expect(fromNewLink).toBe("new");
  expect(takePasscode(browserMemory(), pageAt("https://tv.example/"))).toBe(
    "new",
  );
});

test("with no passcode in the link or the browser there is none", () => {
  expect(
    takePasscode(browserMemory(), pageAt("https://tv.example/")),
  ).toBeNull();
});

test("reads the page's own address unless told otherwise, and takes the passcode out of it", () => {
  history.pushState(null, "", "/watch?from=discord&passcode=fromthepage#x");
  const entries = history.length;

  expect(takePasscode(browserMemory())).toBe("fromthepage");
  expect(`${location.pathname}${location.search}${location.hash}`).toBe(
    "/watch?from=discord#x",
  );
  // Replaced where it stands: no new entry to go back to.
  expect(history.length).toBe(entries);

  history.replaceState(null, "", "/");
});

test("the link's passcode is still used when the browser cannot keep it", () => {
  const memory = browserMemory(storeWithNoStorage());

  expect(
    takePasscode(memory, pageAt("https://tv.example/?passcode=opensesame")),
  ).toBe("opensesame");
  expect(takePasscode(memory, pageAt("https://tv.example/"))).toBe(
    "opensesame",
  );
});

test("the passcode stays in the address when the browser cannot keep it, so a reload still opens", () => {
  const refused = () => {
    throw new DOMException("Denied.", "SecurityError");
  };
  const page = pageAt("https://tv.example/?passcode=opensesame", refused);

  takePasscode(browserMemory(storeWithNoStorage()), page);

  expect(page.address()).toBe("https://tv.example/?passcode=opensesame");
});

test("a link whose path starts with two slashes still opens, and loses its passcode", () => {
  const page = pageAt("https://tv.example//#passcode=opensesame");

  expect(takePasscode(browserMemory(), page)).toBe("opensesame");
  expect(page.address()).toBe("https://tv.example//");
});

test.each([
  ["the query", "https://tv.example/?passcode=x", "https://tv.example/"],
  ["the fragment", "https://tv.example/#passcode=x", "https://tv.example/"],
  [
    "a query and fragment with other things in them",
    "https://tv.example/?a=1&passcode=x#b",
    "https://tv.example/?a=1#b",
  ],
  [
    "the middle of a query, leaving the rest as it was",
    "https://tv.example/?a=b+c&passcode=x&d=%2F",
    "https://tv.example/?a=b+c&d=%2F",
  ],
  [
    "the middle of a fragment",
    "https://tv.example/#a&passcode=x&b=",
    "https://tv.example/#a&b=",
  ],
  [
    "both, when the query's is the one used",
    "https://tv.example/?passcode=query#passcode=hash",
    "https://tv.example/",
  ],
  [
    "both, when the query's is empty",
    "https://tv.example/?passcode=#passcode=hash",
    "https://tv.example/",
  ],
  [
    "both, when the fragment names it with nothing after",
    "https://tv.example/?passcode=x#passcode",
    "https://tv.example/",
  ],
  [
    "a link that names it twice",
    "https://tv.example/?passcode=x&a=1&passcode=y",
    "https://tv.example/?a=1",
  ],
  [
    "both, with other things in them",
    "https://tv.example/?passcode=x&a=1#passcode=y&b",
    "https://tv.example/?a=1#b",
  ],
  [
    "a link with names that only look like it",
    "https://tv.example/?passcodex=1&passcode=x#mypasscode=2",
    "https://tv.example/?passcodex=1#mypasscode=2",
  ],
  [
    "a link to another path",
    "https://tv.example/some/where?passcode=x",
    "https://tv.example/some/where",
  ],
])("takes the passcode out of %s once it is kept", (_where, address, after) => {
  const page = pageAt(address);

  expect(takePasscode(browserMemory(), page)).not.toBeNull();

  expect(page.address()).toBe(after);
});

test.each([
  "https://tv.example/",
  "https://tv.example/?a=1#b",
  // Not a passcode, so nothing to take out.
  "https://tv.example/?passcode=",
  "https://tv.example/?code=x#passcode",
])("leaves %s as it is", (address) => {
  const page = pageAt(address);

  takePasscode(browserMemory(), page);

  expect(page.address()).toBe(address);
});
