// Stub left by ticket 6. Ticket 13 fills this file and keeps these exports.
import type { SessionsCore } from "./state";

const notImplemented = (): never => {
  throw new Error("not implemented: ticket 13 fills server/core/sessions.ts");
};

export const createSessionState: SessionsCore["createSessionState"] =
  notImplemented;
export const watchChannel: SessionsCore["watchChannel"] = notImplemented;
export const heartbeat: SessionsCore["heartbeat"] = notImplemented;
export const leaveSession: SessionsCore["leaveSession"] = notImplemented;
export const tickSessions: SessionsCore["tickSessions"] = notImplemented;
export const viewerCounts: SessionsCore["viewerCounts"] = notImplemented;
