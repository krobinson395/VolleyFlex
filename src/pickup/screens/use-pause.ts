import { useEffect, useState } from "react";

/**
 * Whether less than a second has passed since something new happened, so that a
 * double tap can't press a button that just moved or changed. `press` starts the
 * second again. Without anything (`null`) there is no pause.
 */
export function usePause(happened: object | string | null) {
  const [over, setOver] = useState<object | string | null>(null);
  const [presses, setPresses] = useState(0);
  const isPaused = happened !== null && over !== happened;
  useEffect(() => {
    if (!isPaused) return;
    const timer = setTimeout(() => setOver(happened), 1000);
    return () => clearTimeout(timer);
  }, [happened, isPaused, presses]);
  return { isPaused, press: () => setPresses((count) => count + 1) };
}
