// Who is watching what, and when a forgotten page is let go (T5, T6, D9).
// A session is its id, its channel and two moments, and nothing else about a
// viewer (A5). Pure: the clock and every duration are passed in.
import type {
  ChannelNumber,
  SessionId,
  StillWatching,
  Timestamp,
} from "@discord-tv/shared";
import type {
  Session,
  SessionEffect,
  SessionSettings,
  SessionState,
  SessionStep,
  SessionsCore,
} from "./state";

export const createSessionState: SessionsCore["createSessionState"] = () => ({
  sessions: new Map(),
});

/** Counted in a map, so no channel can be mistaken for a property of Object. */
const countByChannel = (state: SessionState): Map<ChannelNumber, number> => {
  const counts = new Map<ChannelNumber, number>();
  for (const { channel } of state.sessions.values()) {
    counts.set(channel, (counts.get(channel) ?? 0) + 1);
  }
  return counts;
};

export const viewerCounts: SessionsCore["viewerCounts"] = (state) =>
  Object.fromEntries(countByChannel(state));

/**
 * When a session is asked "Still watching?" and when it is released, for as
 * long as the viewer does not interact. This is what goes out in
 * `HeartbeatResponse.stillWatching`. The session is in the prompt state from
 * `asksAt` until `stopsAt`.
 */
export const stillWatching = (
  session: Session,
  settings: SessionSettings,
): StillWatching => {
  const asksAt = session.lastInteractionAt + settings.idleTimeoutMs;
  return { asksAt, stopsAt: asksAt + settings.idleGraceMs };
};

/**
 * The step to a new set of sessions. The counts are announced only when they
 * changed, followed by each channel that lost its last viewer.
 */
const stepTo = (
  before: SessionState,
  sessions: ReadonlyMap<SessionId, Session>,
): SessionStep => {
  const state: SessionState = { sessions };
  const was = countByChannel(before);
  const counts = countByChannel(state);
  const emptied = [...was.keys()].filter((channel) => !counts.has(channel));
  const changed =
    emptied.length > 0 ||
    [...counts].some(([channel, count]) => was.get(channel) !== count);
  if (!changed) return { state, effects: [] };
  return {
    state,
    effects: [
      { type: "viewers", viewers: Object.fromEntries(counts) },
      ...emptied.map((channel): SessionEffect => ({
        type: "channel-empty",
        channel,
      })),
    ],
  };
};

const putOn = (
  state: SessionState,
  sessionId: SessionId,
  channel: ChannelNumber,
  lastInteractionAt: Timestamp,
  now: Timestamp,
): SessionStep => {
  const sessions = new Map(state.sessions);
  sessions.set(sessionId, {
    id: sessionId,
    channel,
    lastHeartbeatAt: now,
    lastInteractionAt,
  });
  return stepTo(state, sessions);
};

/** Choosing a channel is an interaction, so the idle time starts again. */
export const watchChannel: SessionsCore["watchChannel"] = (
  state,
  sessionId,
  channel,
  now,
) => putOn(state, sessionId, channel, now, now);

/**
 * `watchChannel` for the page's own re-ask (T6), where the idle time carries
 * on: from the session's own if the server still has it, otherwise from
 * `asksAt`, when the page says "Still watching?" was due. Never later than
 * choosing the channel would set it.
 */
export const watchAgain = (
  state: SessionState,
  sessionId: SessionId,
  channel: ChannelNumber,
  asksAt: Timestamp,
  settings: SessionSettings,
  now: Timestamp,
): SessionStep => {
  const since =
    state.sessions.get(sessionId)?.lastInteractionAt ??
    Math.min(asksAt - settings.idleTimeoutMs, now);
  return putOn(state, sessionId, channel, since, now);
};

/**
 * A session stays known until the tick that drops it, so the caller ticks
 * first when a heartbeat must not revive a session whose time has passed.
 */
export const heartbeat: SessionsCore["heartbeat"] = (
  state,
  sessionId,
  interacted,
  now,
) => {
  const known = state.sessions.get(sessionId);
  if (!known) return { state, effects: [], session: null };
  const session: Session = {
    ...known,
    lastHeartbeatAt: now,
    lastInteractionAt: interacted ? now : known.lastInteractionAt,
  };
  const sessions = new Map(state.sessions).set(sessionId, session);
  return { state: { sessions }, effects: [], session };
};

export const leaveSession: SessionsCore["leaveSession"] = (
  state,
  sessionId,
) => {
  if (!state.sessions.has(sessionId)) return { state, effects: [] };
  const sessions = new Map(state.sessions);
  sessions.delete(sessionId);
  return stepTo(state, sessions);
};

export const tickSessions: SessionsCore["tickSessions"] = (
  state,
  settings,
  now,
) => {
  const kept = new Map<SessionId, Session>();
  for (const session of state.sessions.values()) {
    const silent = now >= session.lastHeartbeatAt + settings.heartbeatTimeoutMs;
    const unanswered = now >= stillWatching(session, settings).stopsAt;
    if (!silent && !unanswered) kept.set(session.id, session);
  }
  if (kept.size === state.sessions.size) return { state, effects: [] };
  return stepTo(state, kept);
};
