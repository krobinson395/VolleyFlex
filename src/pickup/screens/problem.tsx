"use client";

import { useEffect, useState } from "react";

/** When the visitor's own connection fails, or the site was just updated. */
export const CONNECTION_PROBLEM =
  "We got no answer, so that may not have worked. Check your connection and try again. If it keeps happening, reload the page. That clears anything you've typed.";

interface Props {
  message?: string;
  /** Whether the person is trying again, and doesn't know the result yet. */
  isWaiting?: boolean;
}

/**
 * What went wrong with a button, or that it is taking long. Goes near the button.
 *
 * Screen readers only notice text appearing in the box. So the box is always
 * there, and the problem goes while waiting, in case the same one happens again.
 */
export function Problem({ message, isWaiting = false }: Props) {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setTimeout(() => setIsSlow(true), 5000);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isWaiting]);
  return (
    <div role="alert">
      {message && !isWaiting && <p className="font-medium text-danger">{message}</p>}
      {isWaiting && isSlow && (
        <p className="font-bold">Still trying. Your signal may be weak.</p>
      )}
    </div>
  );
}
