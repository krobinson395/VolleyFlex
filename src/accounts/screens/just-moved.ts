import { useEffect } from "react";

let lastMove = -Infinity;

/** For a form or question, because the rest of the page moves up when it closes. */
export function useMovesPage() {
  useEffect(
    () => () => {
      lastMove = performance.now();
    },
    [],
  );
}

/**
 * Whether something closed less than a second ago. A button that shouldn't be pressed by
 * accident does nothing then, because it can have moved under the finger of someone who
 * taps twice.
 */
export const justMoved = () => performance.now() - lastMove < 1000;
