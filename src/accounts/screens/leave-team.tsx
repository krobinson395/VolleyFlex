"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { PlayerName } from "@/pickup/screens/player-name";
import { inputStyle, warningStyle } from "@/pickup/screens/styles";
import { deleteTeam, leaveTeam, type LeavingResult } from "../team-actions";
import type { Team } from "../teams";
import { AccountForm } from "./account-form";
import { Opening } from "./opening";
import { Question } from "./question";

interface Props {
  userId: string;
  team: Team;
}

/** Opens the account page once someone isn't on the team anymore. */
function useLeaving() {
  const router = useRouter();
  return async (leaving: Promise<LeavingResult>) => {
    const answer = await leaving;
    // As part of the form's action, which keeps the button from working again until the
    // page is there. Not `push`, because Back shouldn't lead to the team.
    if (answer.hasLeft) startTransition(() => router.replace("/account"));
    return answer;
  };
}

/** For every player except the captain. */
export function LeaveTeam({ userId, team }: Props) {
  const follow = useLeaving();
  return (
    <div>
      <Opening label="Leave team">
        {(close) => (
          <Question
            confirm={(isRetry) => follow(leaveTeam(userId, team.id, isRetry))}
            onClose={close}
            labels={{ yes: "Yes, leave", waiting: "Leaving…", no: "Stay" }}
            todo="leave the team"
            outcome="nobody left the team"
          >
            <PlayerName
              before="Leave "
              name={team.name}
              after="? You won't see the team anymore. To come back, you need an invite link."
            />
          </Question>
        )}
      </Opening>
    </div>
  );
}

/** For the captain, who can't leave. */
export function DeleteTeam({ userId, team }: Props) {
  const isAlone = team.players.length === 1;
  return (
    <section className="flex flex-col gap-3">
      <p>
        {isAlone
          ? "You're the only player. To leave, delete the team."
          : "To leave the team, make someone else the captain first."}
      </p>
      <div>
        <Opening label="Delete team">
          {(close) => <DeleteTeamForm userId={userId} team={team} onClose={close} />}
        </Opening>
      </div>
    </section>
  );
}

function DeleteTeamForm({ userId, team, onClose }: Props & { onClose: () => void }) {
  const follow = useLeaving();
  const count = team.players.length;
  const forWhom = count === 1 ? "" : ` for ${count === 2 ? "both" : `all ${count}`} players`;
  return (
    <AccountForm<"word">
      send={async (data, isRetry) =>
        String(data.get("word")).trim().toLowerCase() === "delete"
          ? follow(deleteTeam(userId, team.id, isRetry))
          : { errors: { word: 'Type the word "delete".' } }
      }
      onSaved={onClose}
      onCancel={onClose}
      isRisky
      label="Delete team"
      waitingLabel="Deleting…"
      cancelLabel="Keep the team"
      todo="delete the team"
      outcome="the team wasn't deleted"
    >
      {(about) => {
        const word = about("word");
        return (
          <>
            {/* Once there are games, this also says that they and their lineups go. */}
            <div className={warningStyle}>
              <PlayerName
                before="This permanently deletes "
                name={team.name}
                after={`${forWhom}. It can't be undone.`}
              />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor={word.attributes.id} className="font-semibold">
                Type &quot;delete&quot; to confirm
              </label>
              <input
                {...word.attributes}
                autoComplete="off"
                autoCapitalize="none"
                className={inputStyle}
              />
              {word.error}
            </div>
          </>
        );
      }}
    </AccountForm>
  );
}
