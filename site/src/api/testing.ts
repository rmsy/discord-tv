// A mocked server for this folder's tests. Nothing else imports it.
import { errorStatus, type ErrorResponse } from "@discord-tv/shared";
import { vi } from "vitest";
import type { EventSourceLike } from "./events";
import type { Fetch } from "./request";
import { browserStore } from "./storage";

/** A server that answers every request with the same JSON. */
export function answering(body: unknown, status = 200) {
  return vi.fn<Fetch>(() => Promise.resolve(Response.json(body, { status })));
}

/** A server that answers every request with one of the contract's errors. */
export function answeringError(error: ErrorResponse) {
  return answering(error, errorStatus[error.error]);
}

/** A server that answers with something that is not JSON, as a proxy does. */
export function answeringText(text: string, status: number) {
  return vi.fn<Fetch>(() => Promise.resolve(new Response(text, { status })));
}

/** A server that cannot be reached: the browser's fetch rejects. */
export function unreachable() {
  return vi.fn<Fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
}

/** A server that never answers. The request ends only when it is aborted. */
export function silent() {
  return vi.fn<Fetch>(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      }),
  );
}

/** What the nth request to a mocked server was. */
export function sent(fetch: ReturnType<typeof vi.fn<Fetch>>, nth = 0) {
  const [input, init = {}] = fetch.mock.calls[nth] ?? [];
  if (typeof input !== "string") throw new Error(`No request number ${nth}`);
  return {
    url: input,
    method: init.method,
    headers: new Headers(init.headers),
    body:
      typeof init.body === "string"
        ? (JSON.parse(init.body) as unknown)
        : undefined,
    init,
  };
}

/** An event stream a test drives by hand. */
export class FakeEventSource implements EventSourceLike {
  /** Every stream opened since the last `reset`, oldest first. */
  static opened: FakeEventSource[] = [];
  static reset() {
    FakeEventSource.opened = [];
  }
  static get latest() {
    const stream = FakeEventSource.opened.at(-1);
    if (!stream) throw new Error("No stream was opened");
    return stream;
  }

  readyState = 0;
  onopen: EventSourceLike["onopen"] = null;
  onmessage: EventSourceLike["onmessage"] = null;
  onerror: EventSourceLike["onerror"] = null;

  constructor(readonly url: string) {
    FakeEventSource.opened.push(this);
  }

  opens() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  sends(data: unknown) {
    this.sendsText(JSON.stringify(data));
  }
  sendsText(data: string) {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
  /** The connection dropped, and the browser is trying again by itself. */
  drops() {
    this.readyState = 0;
    this.onerror?.(new Event("error"));
  }
  /** The answer was not an event stream, and the browser has given up. */
  givesUp() {
    this.readyState = 2;
    this.onerror?.(new Event("error"));
  }
  close() {
    this.readyState = 2;
  }
}

/** A browser that refuses storage outright: reading `localStorage` throws. */
export function storeWithNoStorage() {
  return browserStore(() => {
    throw new DOMException("Denied.", "SecurityError");
  });
}
