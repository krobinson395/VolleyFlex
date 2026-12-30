"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { startSession, type ActionResult } from "../actions";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { mainButtonStyle } from "./styles";

export function StartButton() {
  const [result, start, pending] = useActionState(
    async (): Promise<ActionResult> => {
      try {
        return await startSession();
      } catch (error) {
        // Moving to the host page counts as an error here, and must carry on.
        unstable_rethrow(error);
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
      <button aria-disabled={pending} className={mainButtonStyle}>
        Start a pickup session
      </button>
      <Problem message={result.message} isWaiting={pending} />
    </form>
  );
}
