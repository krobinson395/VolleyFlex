import { useEffect, useState } from "react";

/** In milliseconds, how long a button that just moved or changed can't be pressed. */
export const PAUSE = 500;

/**
 * Whether something new happened less than half a second ago, so that a double tap
 * can't press a button that just moved or changed. `press` starts the pause again.
 * Without anything (`null`) there is no pause.
 */
export function usePause(happened: object | string | null) {
  const [over, setOver] = useState<object | string | null>(null);
  const [presses, setPresses] = useState(0);
  const isPaused = happened !== null && over !== happened;
  useEffect(() => {
    if (!isPaused) return;
    const timer = setTimeout(() => setOver(happened), PAUSE);
    return () => clearTimeout(timer);
  }, [happened, isPaused, presses]);
  return { isPaused, press: () => setPresses((count) => count + 1) };
}
