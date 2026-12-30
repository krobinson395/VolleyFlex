"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { isTooSoon, useIsPaused } from "./moves";

interface Props {
  /** What the button says. */
  label: string;
  /** What takes the button's place. It has to take the focus, and use `useMovesPage`. */
  children: (close: () => void) => ReactNode;
}

/** A button that opens a form or question in its own place. */
export function Opening({ label, children }: Props) {
  const isPaused = useIsPaused();
  const [isOpen, setIsOpen] = useState(false);

  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    // What had focus went with the form or question.
    if (wasOpen.current && !isOpen) button.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);

  if (isOpen) return children(() => setIsOpen(false));
  return (
    <button
      ref={button}
      type="button"
      // Not `disabled`, which would make keyboard users lose their place.
      aria-disabled={isPaused}
      onClick={() => {
        if (!isTooSoon()) setIsOpen(true);
      }}
      className={otherButtonStyle}
    >
      {label}
    </button>
  );
}
