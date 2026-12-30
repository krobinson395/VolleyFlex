"use client";

import { useEffect, useRef } from "react";
import { headingStyle } from "@/pickup/screens/styles";

/**
 * The heading of the account page. When signing up or signing out takes away what had
 * focus, the heading gets it, so that keyboard users don't lose their place.
 */
export function AccountHeading({ state }: { state: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const lastState = useRef(state);
  useEffect(() => {
    if (lastState.current !== state && document.activeElement === document.body) {
      heading.current?.focus();
    }
    lastState.current = state;
  }, [state]);
  return (
    <h1 ref={heading} tabIndex={-1} className={headingStyle}>
      Your account
    </h1>
  );
}
