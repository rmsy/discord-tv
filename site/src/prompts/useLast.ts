import { useState } from "react";

/**
 * The value, or the last one there was once it has gone. A prompt keeps
 * showing what it asked while it fades away.
 */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
