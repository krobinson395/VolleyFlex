"use client";

import type { ComponentProps } from "react";
import { isTooSoon, useIsPaused } from "./moves";

/**
 * A link that does nothing just after the page has moved. With the look of a button, it
 * also looks disabled for that time. Not Next.js's `Link`: see `AccountFrame`.
 */
export function CarefulLink(props: ComponentProps<"a">) {
  const isPaused = useIsPaused();
  return (
    <a
      {...props}
      aria-disabled={isPaused}
      onClick={(event) => {
        if (isTooSoon()) event.preventDefault();
      }}
    />
  );
}
