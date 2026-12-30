"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { ActionResult } from "../actions";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { mainButtonStyle, otherButtonStyle } from "./styles";
import { useCancel, useSending, useUpdates } from "./updates";

interface Props {
  /** What is asked. */
  children: ReactNode;
  /** Gives back an empty result when it worked. */
  remove: () => Promise<ActionResult>;
  onRemoved: () => void;
  onKeep: () => void;
  labels: { remove: string; waiting: string; keep: string };
}

/** Asks before an entry is removed. */
export function RemoveQuestion({ children, remove, onRemoved, onKeep, labels }: Props) {
  const { closedMessage, reportClosed } = useUpdates();
  const [{ message }, submit, pending] = useActionState(
    async (): Promise<ActionResult> => {
      try {
        const result = await remove();
        if (result.isClosed) startTransition(() => reportClosed(result.message));
        if (!result.message) startTransition(onRemoved);
        return result;
      } catch {
        return { message: CONNECTION_PROBLEM };
      }
    },
    {},
  );
  useSending(pending);
  const keep = useCancel(onKeep);

  // The page moves when the question opens. Without this, the second tap of a
  // double tap could remove someone before anyone has read it.
  const [isReady, setIsReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsReady(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <form
      action={submit}
      onSubmit={(event) => {
        if (pending || !isReady) event.preventDefault();
      }}
      className="flex flex-col gap-5"
    >
      {children}
      <Problem message={closedMessage ?? message} isWaiting={pending} />
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button aria-disabled={pending || !isReady} className={mainButtonStyle}>
          {pending ? labels.waiting : labels.remove}
        </button>
        <button
          type="button"
          aria-disabled={pending}
          onClick={() => {
            if (!pending) keep();
          }}
          className={otherButtonStyle}
        >
          {labels.keep}
        </button>
      </div>
    </form>
  );
}
