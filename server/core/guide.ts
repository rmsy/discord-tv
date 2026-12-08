// Stub left by ticket 6. Ticket 15 fills this file and keeps these exports.
import type { GuideCore } from "./state";

const notImplemented = (): never => {
  throw new Error("not implemented: ticket 15 fills server/core/guide.ts");
};

export const nowAndNext: GuideCore["nowAndNext"] = notImplemented;
export const guideWindow: GuideCore["guideWindow"] = notImplemented;
export const guideEndsAt: GuideCore["guideEndsAt"] = notImplemented;
