// `POST /watch`, `/watch/heartbeat` and `/watch/leave`: a friend asks for a
// channel and gets a stream, shared with everyone else on it (T1).
//
// This file owns what starts and stops a channel. It asks the allocator for
// a tuner, has the supervisor start the transcode, puts the viewer on the
// channel once the picture is ready, and stops the channel when nobody is
// left on it or waiting for it (T6). Nothing else starts or stops a
// transcode: the events route and the poller only listen.
import { randomBytes } from "node:crypto";
import {
  errorStatus,
  heartbeatRequestSchema,
  leaveRequestSchema,
  routes,
  watchRequestSchema,
  type ChannelNumber,
  type ErrorResponse,
  type HeartbeatResponse,
  type SessionId,
  type WatchResponse,
} from "@discord-tv/shared";
import type { Context, Handler } from "hono";
import {
  ENTRY_PLAYLIST,
  heartbeat,
  leaveSession,
  releaseTuner,
  requestTuner,
  stillWatching,
  tunerOpened,
  watchChannel,
} from "../core";
import { TuneError } from "../device";
import type { Runtime } from "../runtime";
import type { ChannelRun } from "../transcode";
import type { ServerContext } from "./app";

export interface WatchRoutes {
  /** `POST /watch`. Answers `WatchResponse` once the picture is ready. */
  watch: Handler;
  /** `POST /watch/heartbeat`. Answers `HeartbeatResponse`. */
  heartbeat: Handler;
  /** `POST /watch/leave`. Answers 204 with no body. */
  leave: Handler;
}

export type CreateWatchRoutes = (server: ServerContext) => WatchRoutes;

/**
 * What nginx answers a request whose sender has gone. Nobody reads it: it
 * is what the request log shows for a page that closed, or hung up to
 * choose another channel, while its channel was still starting.
 */
const CLIENT_CLOSED_REQUEST = 499;

const fail = (c: Context, error: ErrorResponse): Response =>
  c.json<ErrorResponse>(error, errorStatus[error.error]);

/**
 * What a request that was withdrawn is answered. A page that is still
 * there asked for another channel since, or left, and hears what it would
 * for any channel it did not get.
 */
const withdrawnAnswer = (c: Context): Response =>
  c.req.raw.signal.aborted
    ? new Response(null, { status: CLIENT_CLOSED_REQUEST })
    : fail(c, { error: "tune_failed" });

/**
 * The request's body as JSON, whatever its `Content-Type`: a leave sent as
 * the page closes cannot say what it is. Undefined when it is not JSON.
 */
const jsonBody = (c: Context): Promise<unknown> =>
  c.req.json<unknown>().catch(() => undefined);

/** An id that says nothing about who it is for (A5). */
const newSessionId = (): SessionId => randomBytes(18).toString("base64url");

/**
 * How a wait for a run's picture ended: it is ready, the request was
 * withdrawn first, or the run ended first, with what `run.ready` rejected
 * with. Never rejects.
 */
const readyOrWithdrawn = (
  run: ChannelRun,
  withdrawn: AbortSignal,
): Promise<"ready" | "withdrawn" | { failed: unknown }> =>
  new Promise((resolve) => {
    if (withdrawn.aborted) return resolve("withdrawn");
    const give = (): void => resolve("withdrawn");
    withdrawn.addEventListener("abort", give, { once: true });
    void run.ready
      .then(
        () => resolve("ready"),
        (failed: unknown) => resolve({ failed }),
      )
      .finally(() => withdrawn.removeEventListener("abort", give));
  });

/** A channel the server has a tuner for, starting or on. */
interface Held {
  /** This start of the channel. Another start is another `Held`. */
  run: ChannelRun;
  /**
   * How many requests are waiting for the picture. Nobody is on a channel
   * until it is ready, so while it starts these are all that keep it.
   */
  waiting: number;
}

/** What starts and stops channels on one server. */
interface Streams {
  routes: WatchRoutes;
  folder: (channel: ChannelNumber) => string | null;
}

function createStreams({
  config,
  runtime,
  log,
  device,
  transcoder,
}: ServerContext): Streams {
  const { clock } = runtime;
  /**
   * One for every slot the allocator has, taken and let go of together, so
   * a channel has a tuner here exactly when it has a run.
   */
  const held = new Map<ChannelNumber, Held>();

  const watching = (channel: ChannelNumber): SessionId[] =>
    [...runtime.state.sessions.sessions.values()]
      .filter((session) => session.channel === channel)
      .map((session) => session.id);

  /**
   * Gives the channel's tuner back, unless the channel has been let go of
   * already or started again since.
   *
   * @returns Whether it was this one's to give back.
   */
  const letGo = (on: Held): boolean => {
    const { channel } = on.run;
    if (held.get(channel) !== on) return false;
    held.delete(channel);
    runtime.set({ tuners: releaseTuner(runtime.state.tuners, channel) });
    return true;
  };

  /** Stops a channel that nobody is on and nobody is waiting for. */
  const stopIfUnwatched = (channel: ChannelNumber): void => {
    const on = held.get(channel);
    if (!on || on.waiting > 0 || watching(channel).length > 0) return;
    // In this order: stopping closes the device's stream, and a stream left
    // open after its tuner is given back would be counted as someone at
    // home (`server/device/poller.ts`). What is left of the run goes in its
    // own time, and the supervisor holds the channel's next start until
    // then.
    void on.run.stop();
    letGo(on);
  };

  /** Takes a tuner's worth of state for a run the supervisor has begun. */
  const hold = (channel: ChannelNumber): Held => {
    const run = transcoder.start(channel);
    const on: Held = { run, waiting: 0 };
    held.set(channel, on);

    void run.tuner.then((resource) => {
      // The allocator cannot tell two starts of one channel apart, so it is
      // told only while this is still the one.
      if (resource === null || held.get(channel) !== on) return;
      runtime.set({
        tuners: tunerOpened(runtime.state.tuners, channel, resource),
      });
    });

    void run.ended.then((error) => {
      // Stopped from here, it has been let go of already.
      if (!letGo(on)) return;
      // It ended by itself, or the server is stopping. Whoever was on it is
      // on nothing now, and is told so by the next heartbeat: the page then
      // asks to watch again.
      const viewers = watching(channel);
      if (error && viewers.length > 0) {
        log.warn("channel_lost", {
          channel,
          code: error.code,
          viewers: viewers.length,
        });
      }
      for (const viewer of viewers) {
        runtime.applySessions(leaveSession(runtime.state.sessions, viewer));
      }
    });
    return on;
  };

  // The last viewer left, moved to another channel, or was let go of by the
  // clock: after 2 hours idle and no answer, or when the page went quiet.
  runtime.events.on("channel-empty", ({ channel }) => stopIfUnwatched(channel));

  /**
   * The request each session asked last, while it is still waiting: abort
   * it to withdraw it. A viewer who chooses one channel and then another
   * gets the second, whichever picture is ready first, and one who leaves
   * is not put on the channel they were waiting for.
   */
  const lastAsk = new Map<SessionId, AbortController>();

  /**
   * Puts whoever asked on a channel, once its picture is ready.
   *
   * @param withdrawn Aborted when the request is no longer wanted: its
   *   sender hung up, asked for another channel, or left.
   */
  const tune = async (
    c: Context,
    channel: ChannelNumber,
    sessionId: SessionId | undefined,
    withdrawn: AbortSignal,
  ): Promise<Response> => {
    // Their sender hung up before it was read: no tuner is taken for it.
    if (withdrawn.aborted) return withdrawnAnswer(c);
    const { state, decision } = requestTuner(
      runtime.state.tuners,
      channel,
      clock.now(),
    );
    if (decision.kind === "busy") {
      return fail(c, { error: "all_tuners_busy", joinable: decision.joinable });
    }
    runtime.set({ tuners: state });
    const on = held.get(channel) ?? hold(channel);

    on.waiting += 1;
    // As it is withdrawn, not when this request next runs: a viewer's next
    // request, which is what withdraws it, must find the tuner free.
    const withdraw = (): void => {
      on.waiting -= 1;
      stopIfUnwatched(channel);
    };
    withdrawn.addEventListener("abort", withdraw, { once: true });
    const outcome = await readyOrWithdrawn(on.run, withdrawn);

    // Whatever the wait came to, if it was withdrawn on the way.
    if (withdrawn.aborted || outcome === "withdrawn") {
      return withdrawnAnswer(c);
    }
    withdrawn.removeEventListener("abort", withdraw);
    // Nothing waits between here and the viewer being put on the channel,
    // so nothing can take the channel for unwatched on the way.
    on.waiting -= 1;

    if (outcome !== "ready") {
      const { failed } = outcome;
      if (!(failed instanceof TuneError)) {
        // The run was stopped under a request that still wanted it, which
        // only a server that is stopping does.
        stopIfUnwatched(channel);
        throw failed;
      }
      // Nothing is left of the run by now. Its tuner goes back before the
      // answer, so that the answer lists what can be joined now.
      letGo(on);
      if (failed.code !== "all_tuners_busy") {
        return fail(c, { error: failed.code });
      }
      // The device itself had no tuner free: someone at home took one a
      // moment ago.
      return fail(c, {
        error: failed.code,
        joinable: runtime.state.tuners.slots.map((slot) => slot.channel),
      });
    }
    // It was on, and ended by itself a moment ago: what is left of it is
    // still going. The run's own end tells whoever is on it.
    if (on.run.folder() === null) return fail(c, { error: "tune_failed" });

    // Only now does the viewer move, so a request that failed has left them
    // on the channel they were on. An id the server no longer knows, or
    // none, gets a new one.
    const { sessions } = runtime.state;
    const id =
      sessionId !== undefined && sessions.sessions.has(sessionId)
        ? sessionId
        : newSessionId();
    // The channel they came from stops here if they were its last.
    runtime.applySessions(watchChannel(sessions, id, channel, clock.now()));

    return c.json<WatchResponse>({
      sessionId: id,
      channel,
      joined: decision.kind === "join",
      playlistPath: `${routes.hls}/${channel}/${ENTRY_PLAYLIST}`,
      heartbeatIntervalMs: config.sessions.heartbeatIntervalMs,
      serverTime: clock.now(),
      targetDelayMs: config.targetDelayMs,
    });
  };

  const watch: Handler = async (c) => {
    const asked = watchRequestSchema.safeParse(await jsonBody(c));
    if (!asked.success) return fail(c, { error: "bad_request" });
    const { channel, sessionId } = asked.data;
    // A hidden channel does not exist here (D7).
    if (!device.channel(channel)) return fail(c, { error: "unknown_channel" });

    const ask = new AbortController();
    const withdrawn = AbortSignal.any([c.req.raw.signal, ask.signal]);
    // A first request has no session yet, and nothing to be put in order.
    if (sessionId === undefined) return tune(c, channel, sessionId, withdrawn);

    // Before the allocator is asked, so that the tuner of a channel they
    // no longer wait for is free for the one they want now.
    lastAsk.get(sessionId)?.abort();
    lastAsk.set(sessionId, ask);
    try {
      return await tune(c, channel, sessionId, withdrawn);
    } finally {
      if (lastAsk.get(sessionId) === ask) lastAsk.delete(sessionId);
    }
  };

  const sendHeartbeat: Handler = async (c) => {
    const asked = heartbeatRequestSchema.safeParse(await jsonBody(c));
    if (!asked.success) return fail(c, { error: "bad_request" });
    const { sessionId, interacted } = asked.data;

    // A session whose time is up is let go of first, whenever the clock
    // last looked, so that a heartbeat never brings one back.
    runtime.tick();
    const step = heartbeat(
      runtime.state.sessions,
      sessionId,
      interacted,
      clock.now(),
    );
    runtime.applySessions(step);
    if (!step.session) return fail(c, { error: "unknown_session" });

    return c.json<HeartbeatResponse>({
      serverTime: clock.now(),
      targetDelayMs: config.targetDelayMs,
      stillWatching: stillWatching(step.session, config.sessions),
    });
  };

  const leave: Handler = async (c) => {
    const asked = leaveRequestSchema.safeParse(await jsonBody(c));
    if (!asked.success) return fail(c, { error: "bad_request" });
    const { sessionId } = asked.data;

    // A channel they were still waiting for is not theirs to get now.
    lastAsk.get(sessionId)?.abort();
    // For a session the server no longer knows this changes nothing, and
    // the answer is the same.
    runtime.applySessions(leaveSession(runtime.state.sessions, sessionId));
    return c.body(null, 204);
  };

  return {
    folder: (channel) => held.get(channel)?.run.folder() ?? null,
    routes: { watch, heartbeat: sendHeartbeat, leave },
  };
}

/**
 * One for each server. `app.ts` makes the watch routes and the HLS route
 * separately, and the HLS route has to know which channels the watch
 * routes have on.
 */
const streamsOfRuntime = new WeakMap<Runtime, Streams>();

const streamsOf = (server: ServerContext): Streams => {
  let streams = streamsOfRuntime.get(server.runtime);
  if (!streams) {
    streams = createStreams(server);
    streamsOfRuntime.set(server.runtime, streams);
  }
  return streams;
};

/**
 * The three share whatever starts and stops a channel, so they are made
 * together, once, as the server starts.
 */
export const createWatchRoutes: CreateWatchRoutes = (server) =>
  streamsOf(server).routes;

/**
 * The folder a channel's playlists and segments are in while it is on, and
 * null for a channel that is not: one nobody watches, one still starting,
 * and one the device does not have. The path is the supervisor's own and
 * takes nothing from `channel` as it was written.
 */
export const hlsFolder = (
  server: ServerContext,
  channel: ChannelNumber,
): string | null => streamsOf(server).folder(channel);
