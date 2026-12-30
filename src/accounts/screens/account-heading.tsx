"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { headingStyle, nameBoxStyle } from "@/pickup/screens/styles";

interface Props {
  /** What the page shows now. */
  state: string;
  children: ReactNode;
}

/**
 * The heading of an account page. When a new state, such as after signing out, takes
 * away what had focus, the heading gets it, so that keyboard users don't lose their
 * place.
 */
export function AccountHeading({ state, children }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const lastState = useRef(state);
  useEffect(() => {
    if (lastState.current !== state && document.activeElement === document.body) {
      heading.current?.focus();
    }
    lastState.current = state;
  }, [state]);
  return (
    <h1 ref={heading} tabIndex={-1} className={`${headingStyle} ${nameBoxStyle}`}>
      {children}
    </h1>
  );
}
