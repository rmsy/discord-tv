import { createLogger, type Clock, type Logger } from "../runtime";

export interface CapturedLog {
  log: Logger;
  /** Every line logged so far, as written. */
  lines: string[];
  /** The same lines, read back. */
  entries: () => Record<string, unknown>[];
}

/** A log that keeps its lines for a test to read, and prints nothing. */
export function captureLog(clock: Clock): CapturedLog {
  const lines: string[] = [];
  return {
    log: createLogger({ clock, write: (line) => lines.push(line) }),
    lines,
    entries: () =>
      lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}
