"use client";

import { startTransition, useActionState } from "react";
import { setOpen, type ActionResult } from "../actions";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { otherButtonStyle } from "./styles";
import { useSending, useUpdates } from "./updates";

interface Props {
  hostToken: string;
  isOpen: boolean;
}

/** Closes the session to new players, or opens it again. */
export function OpenSwitch({ hostToken, isOpen }: Props) {
  const { showClosed } = useUpdates();
  const [result, change, pending] = useActionState(
    async (): Promise<ActionResult & { wasOpen?: boolean }> => {
      try {
        const answer = await setOpen(hostToken, !isOpen);
        if (answer.isClosed) startTransition(() => showClosed(answer.message));
        return { ...answer, wasOpen: isOpen };
      } catch {
        return { message: CONNECTION_PROBLEM, wasOpen: isOpen };
      }
    },
    {},
  );
  useSending(pending);
  const label = isOpen ? "Close to new players" : "Open to new players";
  const waiting = isOpen ? "Closing…" : "Opening…";
  return (
    <form
      action={change}
      onSubmit={(event) => {
        if (pending) event.preventDefault();
      }}
      className="flex flex-col items-start gap-2"
    >
      <p>
        {isOpen
          ? "Players can join with this link."
          : "Closed to new players. You can still add people yourself."}
      </p>
      {/* Only the reply can have been lost. If the page shows that it did work, trying
          again would undo it. */}
      <Problem
        message={result.wasOpen === isOpen ? result.message : undefined}
        isWaiting={pending}
      />
      {/* Not `disabled`, which would make keyboard users lose their place. */}
      <button aria-disabled={pending} className={otherButtonStyle}>
        {pending ? waiting : label}
      </button>
    </form>
  );
}
