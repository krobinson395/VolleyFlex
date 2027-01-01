import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { PAUSE } from "@/pickup/screens/use-pause";

// Buttons move or change when a form or question opens or closes, so the next tap of
// someone who keeps tapping can hit one that wasn't there before. For half a second after
// each move, the buttons that matter do nothing. This is shared by everything on the
// screen, and also goes on when another account page opens in its place.

let isPaused = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: boolean) {
  isPaused = next;
  for (const listener of listeners) listener();
}

function pause() {
  clearTimeout(timer);
  timer = setTimeout(() => set(false), PAUSE);
  set(true);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * For anything that moves the page by opening and closing. Also starts a pause when
 * `state` changes. With `isThere`, what the page starts with doesn't start one.
 */
export function useMovesPage(state?: unknown, isThere = false) {
  const skips = useRef(isThere);
  // Before the browser shows the change.
  useLayoutEffect(() => {
    if (!skips.current) pause();
    skips.current = false;
    return pause;
  }, [state]);
}

/**
 * For what opens in the place of a button, together with `useMovesPage`. Its first field
 * gets the focus, or else the whole `box`. That doesn't scroll, because it could put a
 * button where someone just tapped. If a part is off the screen, the page scrolls to it
 * when the pause is over, and then pauses again, unless the person has moved on by then.
 */
export function useOpened(box: RefObject<HTMLElement | null>, isOpened = true) {
  useEffect(() => {
    const opened = box.current;
    if (!isOpened || !opened) return;
    (opened.querySelector<HTMLElement>("input, select") ?? opened).focus({ preventScroll: true });

    const end = new AbortController();
    const unsubscribe = subscribe(() => {
      if (isPaused) return;
      end.abort();
      const { top, bottom } = opened.getBoundingClientRect();
      if (top >= 0 && bottom <= window.innerHeight) return;
      // What doesn't fit on the screen starts at its top.
      const isTall = bottom - top > window.innerHeight;
      opened.scrollIntoView({ block: isTall ? "start" : "nearest" });
      pause();
    });
    end.signal.addEventListener("abort", unsubscribe);
    for (const type of ["wheel", "touchmove", "keydown", "input"]) {
      window.addEventListener(type, () => end.abort(), { signal: end.signal, passive: true });
    }
    return () => end.abort();
  }, [box, isOpened]);
}

/** Whether buttons should look as if they can't be pressed yet. */
export const useIsPaused = () =>
  useSyncExternalStore(
    subscribe,
    () => isPaused,
    () => false,
  );

/** For a press. If it comes too soon, the pause starts again. */
export function isTooSoon(): boolean {
  if (isPaused) pause();
  return isPaused;
}
