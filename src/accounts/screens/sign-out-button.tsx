"use client";

import { useActionState } from "react";
import { CONNECTION_PROBLEM, Problem } from "@/pickup/screens/problem";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { signOut } from "../actions";
import { justMoved } from "./just-moved";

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
  return (
    <form
      action={submit}
      onSubmit={(event) => {
        // The button moves up when the form or invite above it closes, so a double tap
        // there would hit it.
        if (pending || justMoved()) event.preventDefault();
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
