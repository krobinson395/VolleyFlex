"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { startSession, type ActionResult } from "../actions";
import { TIME_LIMIT } from "../time-limit";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { linkButtonStyle, mainButtonStyle } from "./styles";

/** Runs when the browser brings this page back, just as it was. */
function onBroughtBack(run: () => void, signal: AbortSignal) {
  const onShow = (event: PageTransitionEvent) => {
    if (event.persisted) run();
  };
  window.addEventListener("pageshow", onShow, { signal });
}

/**
 * Opens a page as a normal link does, so that the browser shows how it goes. Gives
 * back whether this page is still there after a while, for example because someone
 * stopped the loading. It is false if this page was left and then brought back.
 */
function openPage(path: string): Promise<boolean> {
  window.location.assign(path);
  return new Promise((resolve) => {
    const listening = new AbortController();
    function end(isStillHere: boolean) {
      clearTimeout(timer);
      listening.abort();
      resolve(isStillHere);
    }
    const timer = setTimeout(() => end(true), TIME_LIMIT);
    window.addEventListener("pagehide", () => clearTimeout(timer), {
      signal: listening.signal,
    });
    onBroughtBack(() => end(false), listening.signal);
  });
}

interface Props {
  /** Whether it looks like a link, because something else is the main button. */
  looksLikeLink?: boolean;
}

export function StartButton({ looksLikeLink = false }: Props) {
  /** The host page of a session that was started here, but didn't open. */
  const [readyPath, setReadyPath] = useState<string>();
  useEffect(() => {
    const listening = new AbortController();
    onBroughtBack(() => setReadyPath(undefined), listening.signal);
    return () => listening.abort();
  }, []);

  const [result, start, pending] = useActionState(
    async (): Promise<ActionResult> => {
      try {
        const { hostPath, ...problem } = await startSession();
        if (hostPath && (await openPage(hostPath))) {
          startTransition(() => setReadyPath(hostPath));
        }
        return problem;
      } catch {
        return { message: CONNECTION_PROBLEM };
      }
    },
    {},
  );
  return (
    <form
      action={start}
      onSubmit={(event) => {
        if (pending) event.preventDefault();
      }}
      className="flex flex-col items-start gap-3"
    >
      {/* Not `disabled`, which would make keyboard users lose their place. */}
      <button
        aria-disabled={pending}
        className={looksLikeLink ? linkButtonStyle : mainButtonStyle}
      >
        Start a pickup session
      </button>
      <Problem message={result.message} isWaiting={pending} />
      {readyPath && !pending && (
        <p>
          Your session is ready.{" "}
          <a href={readyPath} className="font-semibold underline">
            Open your session
          </a>
        </p>
      )}
    </form>
  );
}
