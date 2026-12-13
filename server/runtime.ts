// What every part of the home server shares: the clock, the log, the state
// and the events that say it changed. Nothing here talks to the device, to
// ffmpeg or to a page.
import {
  PASSCODE_QUERY,
  type Availability,
  type Timestamp,
} from "@discord-tv/shared";
import {
  createSessionState,
  createTunerState,
  tickSessions,
  tunerAvailability,
  type ServerState,
  type SessionEffect,
  type SessionSettings,
  type SessionStep,
} from "./core";

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

/**
 * The only clock the server reads, so that a test can stand in for it and
 * move time by hand (`server/testing/fake-clock.ts`). What time it is
 * always comes from `now()` here.
 *
 * Which clock a wait uses depends on what it waits for:
 *
 * - A moment in the server's own time uses `setTimeout` here, never the
 *   global one, so that a test can move it. The session tick is one.
 * - How long to wait for the device or ffmpeg uses the real clock:
 *   `AbortSignal.timeout`, or the global `setTimeout`. `device.discover()`
 *   giving the device 10 seconds to answer is one. The device and ffmpeg
 *   run in real time, so a limit on them kept here would never pass unless
 *   a test moved time, and would end at once when a test does.
 */
export interface Clock {
  now: () => Timestamp;
  /**
   * Runs `task` once, `delayMs` from now. Call what it returns to cancel.
   * A task that starts a read returns its promise, so that a test can wait
   * for it (`FakeClock.settled`). The promise never rejects: the task
   * handles the read's failure itself.
   */
  setTimeout: (task: () => void | Promise<void>, delayMs: number) => () => void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (task, delayMs) => {
    const timer = setTimeout(() => void task(), delayMs);
    return () => clearTimeout(timer);
  },
};

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

export type LogFields = Record<string, unknown>;

/**
 * One line of JSON per event: `time`, `level`, `event`, then the fields.
 *
 * Never pass the passcode, a `DeviceAuth`, a request's query string, or
 * anything about a viewer: no address, no browser, no session id. Log a
 * request by its path alone, because the query can carry the passcode.
 */
export interface Logger {
  info: (event: string, fields?: LogFields) => void;
  warn: (event: string, fields?: LogFields) => void;
  error: (event: string, fields?: LogFields) => void;
}

export type LogLevel = "info" | "warn" | "error";

/** What a secret is replaced with. */
export const REDACTED = "[redacted]";
const SECRET_FIELD = new RegExp(
  `^(${PASSCODE_QUERY}|deviceauth|authorization)$`,
  "i",
);
// The "=" may itself be percent-encoded, in an address that was mangled.
const SECRET_IN_QUERY = new RegExp(
  `(${PASSCODE_QUERY}|DeviceAuth)(=|%3D)[^&\\s"<>]*`,
  "gi",
);
const SECRET_IN_HEADER = /\bBearer +\S+/gi;

/** The text with every passcode, `DeviceAuth` and bearer token blanked. */
export function redactText(text: string): string {
  return text
    .replace(SECRET_IN_QUERY, `$1$2${REDACTED}`)
    .replace(SECRET_IN_HEADER, `Bearer ${REDACTED}`);
}

/** True for a field whose value is a secret whatever it holds. */
export const isSecretField = (field: string): boolean =>
  SECRET_FIELD.test(field);

/** What is written of an error: JSON says nothing of one unless spelled out. */
export function errorFields(error: Error): LogFields {
  const { name, message, stack, cause } = error;
  const { code, errors } = error as { code?: unknown; errors?: unknown };
  return { name, message, code, stack, cause, errors };
}

/**
 * A second guard behind the rule above, not the rule. A secret that still
 * reaches a log line, inside an address in an error's message for example,
 * is blanked.
 */
function redact(field: string, value: unknown): unknown {
  if (SECRET_FIELD.test(field)) return REDACTED;
  if (value instanceof Error) return errorFields(value);
  if (typeof value === "string") return redactText(value);
  return value;
}

/**
 * Where a copy of each line goes besides its own output: the line's fields,
 * already redacted, as they were written.
 */
export type LogCopy = (
  level: LogLevel,
  event: string,
  fields: LogFields,
) => void;

let copy: LogCopy | null = null;

/**
 * Sends a copy of every line any logger writes from now on to `to` as well.
 * Only monitoring calls it (`server/instrument.ts`). Call what it returns to
 * stop.
 */
export function copyLogsTo(to: LogCopy): () => void {
  copy = to;
  return () => {
    if (copy === to) copy = null;
  };
}

/** Without `write`, lines go to standard output. */
export function createLogger(options: {
  clock: Clock;
  write?: (line: string) => void;
}): Logger {
  const { clock } = options;
  const write = options.write ?? ((line) => process.stdout.write(`${line}\n`));
  const at =
    (level: LogLevel) =>
    (event: string, fields?: LogFields): void => {
      const time = new Date(clock.now()).toISOString();
      let line: string;
      try {
        line = JSON.stringify({ time, level, event, ...fields }, redact);
      } catch {
        // A field JSON cannot write, such as one that contains itself.
        line = JSON.stringify({ time, level, event, unloggable: true });
      }
      write(line);
      if (!copy) return;
      try {
        // What was written, so the copy is redacted the same way.
        const written = JSON.parse(line) as LogFields;
        delete written.time;
        delete written.level;
        delete written.event;
        copy(level, event, written);
      } catch {
        // Monitoring that fails must not keep the server from logging.
      }
    };
  return { info: at("info"), warn: at("warn"), error: at("error") };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * What the rest of the server is told when the state changes. Each event
 * carries its whole value, like the events pages are pushed.
 */
export type ServerEvent =
  | SessionEffect
  /** Which channels can be watched changed (T3, T4). */
  | { type: "availability"; availability: Availability };

type EventOfType<Type extends ServerEvent["type"]> = Extract<
  ServerEvent,
  { type: Type }
>;

type Listener = (event: ServerEvent) => void;

export interface Events {
  /**
   * Calls `listener` for every event of one type, in the order they happen.
   * Call what it returns to stop.
   */
  on: <Type extends ServerEvent["type"]>(
    type: Type,
    listener: (event: EventOfType<Type>) => void,
  ) => () => void;
}

// ---------------------------------------------------------------------------
// The runtime
// ---------------------------------------------------------------------------

/** How often the sessions are checked for ones whose time is up. */
export const TICK_INTERVAL_MS = 1000;

export interface Runtime {
  readonly clock: Clock;
  /** The state as it is now. Never change it in place: use `set`. */
  readonly state: ServerState;
  /**
   * Replaces parts of the state. When a change to `tuners` changes which
   * channels can be watched, `availability` is announced, so whoever takes or
   * frees a tuner never announces it themselves.
   */
  set: (change: Partial<Omit<ServerState, "sessions">>) => void;
  /**
   * Stores what a function of `core/sessions.ts` gave back and announces its
   * effects in order. Every change to the sessions goes through here:
   *
   *     const step = heartbeat(runtime.state.sessions, id, interacted, now);
   *     runtime.applySessions(step);
   */
  applySessions: (step: SessionStep) => void;
  readonly events: Events;
  /**
   * Lets go of every session whose time is up, as of now. The clock does
   * this every second once `start` is called. A route can call it first when
   * it must not act on a session that the next tick would drop.
   */
  tick: () => void;
  /** Starts the clock tick. */
  start: () => void;
  /** Stops the clock tick. */
  stop: () => void;
}

const sameAvailability = (a: Availability, b: Availability): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The state starts with no channels, no guide, nobody watching and no tuners
 * at all. `server/index.ts` sets the tuners once the device has said how
 * many it has.
 */
export function createRuntime(options: {
  clock: Clock;
  log: Logger;
  sessions: SessionSettings;
}): Runtime {
  const { clock, log, sessions: settings } = options;
  let state: ServerState = {
    channels: [],
    tuners: createTunerState(0),
    sessions: createSessionState(),
    guide: null,
  };
  const listeners = new Set<Listener>();
  let cancelTick: (() => void) | null = null;

  // An event announced by a listener waits its turn, so that every listener
  // hears the events in the order they happened.
  const waiting: ServerEvent[] = [];
  let publishing = false;
  const publish = (event: ServerEvent): void => {
    waiting.push(event);
    if (publishing) return;
    publishing = true;
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      for (const listener of [...listeners]) {
        try {
          listener(next);
        } catch (error) {
          // A listener that fails must not keep the others from hearing.
          log.error("listener_failed", { type: next.type, error });
        }
      }
    }
    publishing = false;
  };

  const tick = (): void => {
    runtime.applySessions(tickSessions(state.sessions, settings, clock.now()));
  };

  const scheduleTick = (): void => {
    const cancel = clock.setTimeout(() => {
      try {
        tick();
      } catch (error) {
        log.error("tick_failed", { error });
      }
      // A listener may have stopped the runtime during the tick, or stopped
      // and started it, which has set a tick of its own.
      if (cancelTick === cancel) scheduleTick();
    }, TICK_INTERVAL_MS);
    cancelTick = cancel;
  };

  const runtime: Runtime = {
    clock,
    get state() {
      return state;
    },
    set({
      channels = state.channels,
      tuners = state.tuners,
      guide = state.guide,
    }) {
      const before = tunerAvailability(state.tuners);
      state = { ...state, channels, tuners, guide };
      const availability = tunerAvailability(tuners);
      if (sameAvailability(before, availability)) return;
      publish({ type: "availability", availability });
    },
    applySessions(step) {
      state = { ...state, sessions: step.state };
      step.effects.forEach(publish);
    },
    events: {
      on(type, listener) {
        const whenOfType: Listener = (event) => {
          if (event.type === type) listener(event as EventOfType<typeof type>);
        };
        listeners.add(whenOfType);
        return () => listeners.delete(whenOfType);
      },
    },
    tick,
    start() {
      if (!cancelTick) scheduleTick();
    },
    stop() {
      cancelTick?.();
      cancelTick = null;
    },
  };
  return runtime;
}
