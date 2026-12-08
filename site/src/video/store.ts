/** A value that says when it has changed, in the shape React's `useSyncExternalStore` takes. */
export interface Readable<T> {
  /** The value now. It is the same object until something in it changes. */
  get: () => T;
  /** Calls `listener` after every change, until the function it returns is called. */
  subscribe: (listener: () => void) => () => void;
}

export interface Store<T> extends Readable<T> {
  /** Replaces the parts given. Listeners hear only of a real change. */
  set: (patch: Partial<T>) => void;
}

/** For small values of plain data: a change is told by comparing them as JSON. */
export function createStore<T extends object>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set(patch) {
      const next = { ...value, ...patch };
      if (JSON.stringify(next) === JSON.stringify(value)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
  };
}
