"use client";

import { useActionState, type RefObject } from "react";
import { CONNECTION_PROBLEM, Problem } from "@/pickup/screens/problem";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { signOut } from "../actions";

interface Props {
  /** When the name form above this button closed, as told by `performance.now()`. */
  formClosedAt?: RefObject<number>;
}

export function SignOutButton({ formClosedAt }: Props) {
  const [message, submit, pending] = useActionState(
    async (): Promise<string | undefined> => {
      try {
        await signOut();
      } catch {
        return CONNECTION_PROBLEM;
      }
    },
    undefined,
  );
  return (
    <form
      action={submit}
      onSubmit={(event) => {
        // The button moves to where "Save" was, so a double tap there would hit it.
        const justMoved = formClosedAt && performance.now() - formClosedAt.current < 1000;
        if (pending || justMoved) event.preventDefault();
      }}
      className="flex flex-col items-start gap-3"
    >
      <button aria-disabled={pending} className={otherButtonStyle}>
        Sign out
      </button>
      <Problem message={message} isWaiting={pending} />
    </form>
  );
}
