"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { isTooSoon, useIsPaused } from "./moves";

interface Props {
  /** What the button says. */
  label: string;
  /** What takes the button's place. It has to take the focus, and use `useMovesPage`. */
  children: (close: () => void) => ReactNode;
  /** What is above and below the button while it's there, and goes when it opens. */
  above?: ReactNode;
  below?: ReactNode;
  /** The same for what is beside the button. */
  beside?: ReactNode;
}

/** A button that opens a form or question in its own place. */
export function Opening({ label, children, above, below, beside }: Props) {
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
  const closed = (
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
  if (!above && !below && !beside) return closed;
  return (
    <>
      {above}
      <div className="flex flex-wrap gap-3">
        {closed}
        {beside}
      </div>
      {below}
    </>
  );
}
