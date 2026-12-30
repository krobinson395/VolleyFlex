"use client";

import { useRouter } from "next/navigation";
import { startTransition, useActionState, useState } from "react";
import { CONNECTION_PROBLEM, Problem as ProblemText } from "@/pickup/screens/problem";
import { mainButtonStyle, otherButtonStyle } from "@/pickup/screens/styles";
import { usePause } from "@/pickup/screens/use-pause";
import type { Problem } from "../change";
import { dismissInvite, joinTeam } from "../team-actions";
import { teamPath } from "../teams";
import { justMoved, useMovesPage } from "./just-moved";
import { SessionProblem } from "./session-problem";

interface Props {
  userId: string;
  code: string;
  canJoin: boolean;
  /** Whether the invite was kept while signing in, and can be put away. */
  isKept: boolean;
}

/** Joins the team of an invite, or puts the invite away. */
export function InviteButtons({ userId, code, canJoin, isKept }: Props) {
  const router = useRouter();
  const [result, run, pending] = useActionState(
    async (_previous: Problem, action: "join" | "dismiss"): Promise<Problem> => {
      try {
        if (action === "dismiss") {
          await dismissInvite();
          return {};
        }
        const { teamId, ...problem } = await joinTeam(userId, code);
        // As part of the action, which keeps the button from working again until the
        // team is there. Not `push`, because Back shouldn't lead to the used invite.
        if (teamId) startTransition(() => router.replace(teamPath(teamId)));
        return problem;
      } catch {
        return { message: CONNECTION_PROBLEM };
      }
    },
    {},
  );
  const [pressed, setPressed] = useState<"join" | "dismiss">();
  useMovesPage();
  // These can appear where "Save" was in the form for the name, and "Not now" where "Join
  // team" was. Without this, a double tap there could join a team before anyone has read
  // which one, or put the invite away.
  const { isPaused } = usePause(canJoin ? "opened" : "can't join");
  const isWaiting = pending || isPaused;
  return (
    <form
      action={() => run("join")}
      onSubmit={(event) => {
        if (isWaiting || justMoved()) event.preventDefault();
        else setPressed("join");
      }}
      className="flex flex-col gap-3"
    >
      <div>
        <ProblemText message={result.message} isWaiting={pending} />
        <SessionProblem
          problem={result.problem}
          isWaiting={pending}
          todo="join the team"
          outcome="nobody joined the team"
        />
      </div>
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        {canJoin && (
          <button aria-disabled={isWaiting} className={mainButtonStyle}>
            {pending && pressed === "join" ? "Joining…" : "Join team"}
          </button>
        )}
        {isKept && (
          <button
            type="button"
            aria-disabled={isWaiting}
            onClick={() => {
              if (isWaiting || justMoved()) return;
              setPressed("dismiss");
              startTransition(() => run("dismiss"));
            }}
            className={otherButtonStyle}
          >
            Not now
          </button>
        )}
      </div>
    </form>
  );
}
