import { useState } from "react";

/**
 * The value, or the last one while it is missing. A page that stays on it through a dropped
 * connection keeps what the user typed; without it the page unmounts each time the phone locks.
 */
export function useHeldValue<A>(value: A | null): A | null {
  const [held, setHeld] = useState(value);
  if (value !== null && value !== held) setHeld(value);
  return value ?? held;
}
