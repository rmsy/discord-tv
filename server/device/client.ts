// The only code that talks to the HDHomeRun: one typed call for each thing
// the server asks of it. What the device does is in docs/findings/device.md.
import {
  channelNumberSchema,
  type ChannelNumber,
  type TuneFailure,
} from "@discord-tv/shared";
import { z } from "zod";
import {
  deviceDiscoverSchema,
  deviceLineupSchema,
  deviceStatusSchema,
  type DeviceDiscover,
  type DeviceLineupEntry,
  type DeviceTunerStatus,
} from "../core";

/**
 * How long the device is given. These run on the real clock, not on the
 * runtime's: the device answers in real time, and a test that moves its own
 * clock by hours must not time out a request that is on its way.
 */
export interface DeviceTimeouts {
  /** `discover.json`, the lineup and `status.json`, to the end of the reply. */
  jsonMs: number;
  /**
   * A stream request, until the device's reply begins. The device itself
   * takes 10 seconds to say that a channel has no signal, so this is longer.
   */
  streamMs: number;
}

export const DEVICE_TIMEOUTS: DeviceTimeouts = {
  jsonMs: 5_000,
  streamMs: 15_000,
};

/**
 * `GET /lineup_status.json`, as far as the server reads it. Ticket 1's
 * capture of it is `{"ScanInProgress":0,"ScanPossible":1,...}`. Silicondust's
 * own pages do not describe this file, so the field is optional and anything
 * else in it is kept.
 */
export const deviceLineupStatusSchema = z.looseObject({
  /** Not zero while the device is scanning for channels. */
  ScanInProgress: z.number().optional(),
});
export type DeviceLineupStatus = z.infer<typeof deviceLineupStatusSchema>;

/**
 * Added to the message when a request to the device fails with EHOSTUNREACH.
 * That is what a device that is off or unplugged gives, and also what macOS
 * Local Network privacy gives a process it keeps off the home network. That
 * follows the process macOS holds responsible for this one: a server started
 * from a session that has since exited is refused for the rest of its life,
 * while every other process reaches the device, and only a restart cures it
 * (issue 313). A service that launchd starts can be refused for another
 * reason, which a restart does not cure. The runbook covers both.
 */
export const BLOCKED_HINT =
  "If curl reaches the device from this Mac, macOS is keeping this process off the home network: see step 5 of docs/runbook.md";

/** One of the device's JSON calls failed. */
export class DeviceError extends Error {
  /**
   * @param code "unreachable" when the device did not answer, or not in
   *   time. "unexpected" when it did, and the answer is not what its JSON
   *   should be.
   */
  constructor(
    readonly code: "unreachable" | "unexpected",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "DeviceError";
  }
}

/** The device did not give a channel's stream. */
export class TuneError extends Error {
  /** What the device answered with. Null when it did not answer. */
  readonly status: number | null;
  /** Its `X-HDHomeRun-Error` header, such as "807 No Video Data". */
  readonly deviceError: string | null;

  /**
   * @param code The contract's code for it: what `POST /watch` answers.
   * @param options.cause The `DeviceError` when the device did not answer.
   */
  constructor(
    readonly code: TuneFailure["error"],
    message: string,
    options: ErrorOptions & {
      status?: number;
      deviceError?: string | null;
    } = {},
  ) {
    super(message, options);
    this.name = "TuneError";
    this.status = options.status ?? null;
    this.deviceError = options.deviceError ?? null;
  }
}

/**
 * The contract's code for a stream the device refused, from its
 * `X-HDHomeRun-Error` header. The status cannot tell them apart: all tuners
 * in use, no signal and a protected channel are all a 503.
 */
export function tuneFailureOf(
  deviceError: string | null,
): TuneFailure["error"] {
  const code = /^\s*(\d+)\b/.exec(deviceError ?? "")?.[1];
  if (code === "805") return "all_tuners_busy";
  if (code === "807") return "no_signal";
  return "tune_failed";
}

/**
 * Whether a tuner of `status.json` is in use: it has any field besides
 * `Resource`. One tuned by frequency has no `VctNumber`, so that field
 * cannot be what is asked.
 */
export const tunerInUse = (
  tuner: Pick<DeviceTunerStatus, "Resource">,
): boolean => Object.keys(tuner).some((field) => field !== "Resource");

/** A channel's stream, open. */
export interface DeviceStream {
  /**
   * The device's reply itself: its status, which is 200, and its headers.
   * Keep hold of this object for as long as the stream should stay open.
   */
  response: Response;
  /**
   * The reply's body: a raw MPEG transport stream with no end.
   * `Readable.fromWeb(body)` pipes it into ffmpeg. It never ends cleanly:
   * once closed, by `close`, by the caller's signal or by the server
   * stopping, reading it fails with an `AbortError`, and when the device
   * drops the connection it fails with that. Whatever reads it has to
   * handle the error.
   */
  body: ReadableStream<Uint8Array>;
  /**
   * The device's name for the tuner it gave, such as "tuner2", from the
   * `X-HDHomeRun-Resource` header. It is how the server's own tuners are
   * told from ones in use at home.
   */
  resource: string | null;
  /**
   * Closes the connection, which frees the tuner on the device at once.
   * Call it for every stream, one that ended by itself too. Safe to call
   * twice.
   */
  close: () => void;
}

/**
 * Once the server is stopping, every call here rejects with an `AbortError`
 * instead of what its own lines say: nobody is asking any more, and nothing
 * is wrong with the device.
 */
export interface DeviceClient {
  /** `GET /discover.json`. Rejects with a `DeviceError`. */
  discover: () => Promise<DeviceDiscover>;
  /**
   * `GET /lineup.json`: every channel the device has, hidden ones included.
   * Rejects with a `DeviceError`.
   */
  lineup: () => Promise<DeviceLineupEntry[]>;
  /**
   * `GET /lineup_status.json`: whether the device is scanning for channels,
   * when the lineup is not to be trusted. Rejects with a `DeviceError`.
   */
  lineupStatus: () => Promise<DeviceLineupStatus>;
  /**
   * `GET /status.json`: every tuner, in use or not (`tunerInUse`). Rejects
   * with a `DeviceError`.
   */
  status: () => Promise<DeviceTunerStatus[]>;
  /**
   * Asks the device for a channel's stream, which takes a tuner, and
   * resolves once its reply has begun.
   *
   * @param options.signal Gives up when aborted, before the reply or after:
   *   the connection closes and the tuner is free.
   * @throws {TuneError} with the contract's code when the device refuses,
   *   answers anything but a stream, or does not answer in time. When
   *   `options.signal` is what ended it, the signal's reason is thrown
   *   instead.
   */
  openStream: (
    channel: ChannelNumber,
    options?: { signal?: AbortSignal },
  ) => Promise<DeviceStream>;
}

/**
 * Lets go of a reply whose status alone says it is no use, so that its
 * connection does not stay open for a body nobody reads.
 */
const cancelBody = async (response: Response): Promise<void> => {
  await response.body?.cancel().catch(() => {});
};

/**
 * @param options.deviceUrl Where the device's JSON is, with no trailing
 *   slash.
 * @param options.deviceStreamUrl Where its streams are. Port 5004 of the
 *   real device, and some other port of the fake one, so it is never worked
 *   out from `deviceUrl` here.
 * @param options.signal Aborted as the server stops: every request ends,
 *   every stream still open is closed, and nothing more is asked.
 */
export function createDeviceClient(options: {
  deviceUrl: string;
  deviceStreamUrl: string;
  timeouts?: Partial<DeviceTimeouts>;
  signal: AbortSignal;
}): DeviceClient {
  const { deviceUrl, deviceStreamUrl, signal: stopped } = options;
  const timeouts: DeviceTimeouts = {
    jsonMs: options.timeouts?.jsonMs ?? DEVICE_TIMEOUTS.jsonMs,
    streamMs: options.timeouts?.streamMs ?? DEVICE_TIMEOUTS.streamMs,
  };

  /**
   * What ends each request under way and each stream still open. They are
   * kept here to be ended as the server stops, and not tied to `stopped`
   * with `AbortSignal.any`: that keeps a little memory for every call for as
   * long as the signal lives, which is as long as the server runs.
   */
  const open = new Set<AbortController>();
  stopped.addEventListener(
    "abort",
    () => open.forEach((ending) => ending.abort(stopped.reason)),
    { once: true },
  );
  /** Take it out of `open` when the request is over or the stream closed. */
  const begin = (): AbortController => {
    const ending = new AbortController();
    if (stopped.aborted) ending.abort(stopped.reason);
    else open.add(ending);
    return ending;
  };

  /**
   * Asks the device for `url` and hands its reply to `read`. The time limit
   * covers both, and is over as soon as `read` has what it came for.
   *
   * @param what What was asked for, in words, for the error's message.
   * @param ending Ends the request when aborted, and a reply still open.
   * @throws {DeviceError} "unreachable" when the device does not answer, the
   *   connection drops or the time is up. What `read` throws, and the reason
   *   `ending` was aborted with, pass through as they are.
   */
  const ask = async <Result>(
    url: string,
    what: string,
    timeoutMs: number,
    ending: AbortController,
    read: (response: Response) => Promise<Result>,
  ): Promise<Result> => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ending.abort();
    }, timeoutMs);
    // Streams are at another address than the JSON: name the one asked.
    const device = `The device at ${new URL(url).origin}`;
    try {
      return await read(await fetch(url, { signal: ending.signal }));
    } catch (error) {
      if (error instanceof DeviceError || error instanceof TuneError) {
        throw error;
      }
      if (timedOut) {
        throw new DeviceError(
          "unreachable",
          `${device} did not answer ${what} within ${timeoutMs} ms`,
        );
      }
      // Whoever asked has stopped asking: nothing is wrong with the device.
      if (ending.signal.aborted) throw error;
      // fetch says only "fetch failed". Why is in its cause: ECONNREFUSED,
      // EHOSTUNREACH, a connection closed with no reply.
      const { code } = ((error as Error).cause ?? {}) as { code?: unknown };
      const why = typeof code === "string" ? ` (${code})` : "";
      const hint = code === "EHOSTUNREACH" ? `. ${BLOCKED_HINT}` : "";
      throw new DeviceError(
        "unreachable",
        `${device} did not answer ${what}${why}${hint}`,
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
    }
  };

  const getJson = <Result>(
    file: string,
    schema: z.ZodType<Result>,
  ): Promise<Result> => {
    const ending = begin();
    const url = `${deviceUrl}/${file}`;
    return ask(url, file, timeouts.jsonMs, ending, async (response) => {
      if (response.status !== 200) {
        await cancelBody(response);
        throw new DeviceError(
          "unexpected",
          `The device answered ${file} with ${response.status}`,
        );
      }
      const text = await response.text();
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        // The text is left out: `discover.json` carries `DeviceAuth`.
        throw new DeviceError(
          "unexpected",
          `The device answered ${file} with something that is not JSON`,
        );
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        // Names the fields that are wrong, never their values.
        throw new DeviceError(
          "unexpected",
          `The device's ${file} is not what it should be:\n${z.prettifyError(parsed.error)}`,
        );
      }
      return parsed.data;
    }).finally(() => open.delete(ending));
  };

  return {
    discover: () => getJson("discover.json", deviceDiscoverSchema),
    lineup: () => getJson("lineup.json", deviceLineupSchema),
    lineupStatus: () => getJson("lineup_status.json", deviceLineupStatusSchema),
    status: () => getJson("status.json", deviceStatusSchema),

    async openStream(channel, { signal } = {}) {
      // The number goes into the address as it is.
      if (!channelNumberSchema.safeParse(channel).success) {
        throw new TuneError(
          "tune_failed",
          `${JSON.stringify(channel)} is not a channel number`,
        );
      }
      const ending = begin();
      const giveUp = (): void => ending.abort(signal?.reason);
      if (signal?.aborted) giveUp();
      else signal?.addEventListener("abort", giveUp, { once: true });
      const release = (): void => {
        open.delete(ending);
        signal?.removeEventListener("abort", giveUp);
      };
      // However it ends: closed, given up on, or the server stopping.
      ending.signal.addEventListener("abort", release, { once: true });

      const what = `the request for ${channel}`;
      try {
        return await ask(
          `${deviceStreamUrl}/auto/v${channel}`,
          what,
          timeouts.streamMs,
          ending,
          async (response) => {
            const { status, body } = response;
            if (status !== 200 || !body) {
              await cancelBody(response);
              const deviceError = response.headers.get("X-HDHomeRun-Error");
              throw new TuneError(
                tuneFailureOf(deviceError),
                `The device answered ${what} with ${status}${deviceError === null ? "" : ` (${deviceError})`}`,
                { status, deviceError },
              );
            }
            return {
              response,
              body: body as ReadableStream<Uint8Array>,
              resource: response.headers.get("X-HDHomeRun-Resource"),
              close: () => ending.abort(),
            };
          },
        );
      } catch (error) {
        release();
        // A device that does not answer is a tune that failed, to a viewer.
        // The caller's own reason goes back as it is, whatever it is.
        if (error instanceof DeviceError && error !== signal?.reason) {
          throw new TuneError("tune_failed", error.message, { cause: error });
        }
        throw error;
      }
    },
  };
}
