"use client";

import { startTransition, useActionState } from "react";
import { setOpen, type ActionResult } from "../actions";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { otherButtonStyle } from "./styles";
import { useSending, useUpdates } from "./updates";
import { usePause } from "./use-pause";

type SwitchResult = ActionResult & { isAnswered: boolean; wasOpen?: boolean };

interface Props {
  hostToken: string;
  isOpen: boolean;
}

/** Closes the session to new players, or opens it again. */
export function OpenSwitch({ hostToken, isOpen }: Props) {
  const { showClosed } = useUpdates();
  const [result, change, pending] = useActionState(
    async (): Promise<SwitchResult> => {
      try {
        const answer = await setOpen(hostToken, !isOpen);
        if (answer.isClosed) startTransition(() => showClosed(answer.message));
        return { ...answer, isAnswered: true, wasOpen: isOpen };
      } catch {
        return { message: CONNECTION_PROBLEM, isAnswered: false, wasOpen: isOpen };
      }
    },
    { isAnswered: false },
  );
  useSending(pending);
  // Otherwise the last of many taps would undo the first one.
  const { isPaused, press } = usePause(result.isAnswered ? result : null);
  const label = isOpen ? "Close to new players" : "Open to new players";
  const waiting = isOpen ? "Closing…" : "Opening…";
  return (
    <form
      action={change}
      onSubmit={(event) => {
        if (pending || isPaused) event.preventDefault();
        press();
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
      <button aria-disabled={pending || isPaused} className={otherButtonStyle}>
        {pending ? waiting : label}
      </button>
    </form>
  );
}
