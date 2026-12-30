"use client";

import type { ComponentProps } from "react";
import { isTooSoon } from "./moves";

/**
 * A link that does nothing just after the page has moved. Not Next.js's `Link`: see
 * `AccountFrame`.
 */
export function CarefulLink(props: ComponentProps<"a">) {
  return (
    <a
      {...props}
      onClick={(event) => {
        if (isTooSoon()) event.preventDefault();
      }}
    />
  );
}
