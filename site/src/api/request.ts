import { errorResponseSchema } from "@discord-tv/shared";
import type { z } from "zod";
import type { Outcome } from "./outcome";

export type Fetch = typeof fetch;

/** Called through an arrow because the browser's fetch must not be detached. */
export const browserFetch: Fetch = (input, init) => fetch(input, init);

export interface Call<T> {
  url: string;
  /** Sent as JSON, by POST. Without one the request is a GET. */
  body?: unknown;
  headers?: Record<string, string>;
  /** What a good answer's body must match. */
  schema: z.ZodType<T>;
  /** How long to wait for the whole answer before calling it offline. */
  timeoutMs?: number;
  /** Stops the request. Its outcome is then `aborted`. */
  signal?: AbortSignal;
  fetch?: Fetch;
}

/**
 * Sends one request and sorts what comes back (A3, A4). The contract says an
 * answer that is not its own, or no answer at all, means the server cannot be
 * reached. So "private" is only ever the server's own `unauthorized`, and
 * everything that is not the contract's is "offline".
 */
export async function call<T>({
  url,
  body,
  headers,
  schema,
  timeoutMs = 10_000,
  signal,
  fetch: fetchImpl = browserFetch,
}: Call<T>): Promise<Outcome<T>> {
  if (signal?.aborted) return { ok: false, failure: { kind: "aborted" } };

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: body === undefined ? "GET" : "POST",
      headers:
        body === undefined
          ? headers
          : { ...headers, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      // Nothing about the viewer travels with a request, cookies included (A5).
      credentials: "omit",
    });
    // Read inside the timeout, so a body that stalls is offline too.
    const answer: unknown =
      response.status === 204 ? undefined : await response.json();

    if (response.ok) {
      const value = schema.safeParse(answer);
      return value.success
        ? { ok: true, value: value.data }
        : { ok: false, failure: { kind: "offline" } };
    }
    const error = errorResponseSchema.safeParse(answer);
    if (!error.success) return { ok: false, failure: { kind: "offline" } };
    return error.data.error === "unauthorized"
      ? { ok: false, failure: { kind: "private" } }
      : { ok: false, failure: { kind: "refused", error: error.data } };
  } catch {
    // The fetch was refused, timed out or stopped, or the body was not JSON.
    return {
      ok: false,
      failure: { kind: signal?.aborted ? "aborted" : "offline" },
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
