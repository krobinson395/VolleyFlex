"use client";

import { useEffect } from "react";
import { updatePage } from "../actions";

/**
 * Loads the current state of an account page when Back or Forward shows it as the browser
 * kept it. Without an answer, the page stays as it is. Not `router.refresh()`, which leaves
 * the page for the browser's own error then: see "Weak signal" in docs/design/pickup.md.
 */
export function UpdateOnReturn() {
  useEffect(() => {
    // `persisted` means that the browser brought the page back as it was.
    const onShow = (event: PageTransitionEvent) => {
      // After Next.js's own listener, which would discard the new page and load it again. Not
      // in a transition of our own, which would hold back the tabs and links until the answer.
      if (event.persisted) setTimeout(() => void updatePage().catch(() => {}));
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  return null;
}
