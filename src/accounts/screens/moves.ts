import { useLayoutEffect, useSyncExternalStore } from "react";

// Buttons move or change when a form or question opens or closes, so the next tap of
// someone who keeps tapping can hit one that wasn't there before. For a second after each
// move, the buttons that matter do nothing. This is shared by everything on the screen,
// and also goes on when another account page opens in its place.

let isPaused = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: boolean) {
  isPaused = next;
  for (const listener of listeners) listener();
}

function pause() {
  clearTimeout(timer);
  timer = setTimeout(() => set(false), 1000);
  set(true);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * For anything that moves the page by opening and closing. Also starts a pause when
 * `state` changes.
 */
export function useMovesPage(state?: unknown) {
  // Before the browser shows the change.
  useLayoutEffect(() => {
    pause();
    return pause;
  }, [state]);
}

/** Whether buttons should look as if they can't be pressed yet. */
export const useIsPaused = () =>
  useSyncExternalStore(
    subscribe,
    () => isPaused,
    () => false,
  );

/** For a press. If it comes too soon, the second starts again. */
export function isTooSoon(): boolean {
  if (isPaused) pause();
  return isPaused;
}
