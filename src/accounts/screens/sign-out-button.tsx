"use client";

import { useActionState } from "react";
import { CONNECTION_PROBLEM, Problem } from "@/pickup/screens/problem";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { signOut } from "../actions";
import { isTooSoon, useIsPaused } from "./moves";

export function SignOutButton() {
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
  const isPaused = useIsPaused();
  return (
    <form
      action={submit}
      onSubmit={(event) => {
        if (pending || isTooSoon()) event.preventDefault();
      }}
      className="flex flex-col items-start gap-3"
    >
      <button aria-disabled={pending || isPaused} className={otherButtonStyle}>
        Sign out
      </button>
      <Problem message={message} isWaiting={pending} />
    </form>
  );
}
