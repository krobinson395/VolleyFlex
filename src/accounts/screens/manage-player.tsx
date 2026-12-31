"use client";

import { useEffect, useRef, useState } from "react";
import { PlayerName } from "@/pickup/screens/player-name";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { handOverTeam, removePlayer } from "../team-actions";
import { isTooSoon, useIsPaused, useMovesPage } from "./moves";
import { Question } from "./question";

type Choice = "hand over" | "remove";

interface Props {
  userId: string;
  teamId: string;
  player: { id: string; name: string };
  onClose: () => void;
  /** Nobody can know whether the invite link was reset. */
  onLinkLost: () => void;
}

/** What the captain can do with another player. Goes inside an `Opening`. */
export function ManagePlayer({ userId, teamId, player, onClose, onLinkLost }: Props) {
  useMovesPage();
  const isPaused = useIsPaused();
  const [choice, setChoice] = useState<Choice>();
  const choices = useRef<HTMLDivElement>(null);
  useEffect(() => choices.current?.focus(), []);

  if (choice === "hand over") {
    return (
      <Question
        confirm={async () => {
          const { leadsTooMany, ...answer } = await handOverTeam(userId, teamId, player.id);
          if (!leadsTooMany) return answer;
          const details = (
            <div className="font-medium text-danger">
              <PlayerName
                name={player.name}
                after=" already leads 10 teams, and that's the most one person can lead."
              />
            </div>
          );
          return { details };
        }}
        onClose={onClose}
        labels={{ yes: "Yes, hand over", waiting: "Handing over…", no: "Cancel" }}
        todo="hand over the team"
        outcome="the team wasn't handed over"
      >
        <PlayerName
          before="Make "
          name={player.name}
          after=" the captain? You stay on the team as a player, and only the new captain can change this back."
        />
      </Question>
    );
  }
  if (choice === "remove") {
    return (
      <Question
        confirm={() => removePlayer(userId, teamId, player.id)}
        onClose={onClose}
        onLost={onLinkLost}
        labels={{ yes: "Yes, remove", waiting: "Removing…", no: "Cancel" }}
        todo="remove the player"
        outcome="nobody was removed"
      >
        <PlayerName
          before="Remove "
          name={player.name}
          after="? They won't see the team anymore. The invite link is reset too, so they can't come back with the old one."
        />
      </Question>
    );
  }

  const choose = (next: Choice) => () => {
    if (!isTooSoon()) setChoice(next);
  };
  return (
    <div ref={choices} tabIndex={-1} className="flex w-full flex-wrap gap-3">
      <button
        type="button"
        aria-disabled={isPaused}
        onClick={choose("hand over")}
        className={otherButtonStyle}
      >
        Make captain
      </button>
      <button
        type="button"
        aria-disabled={isPaused}
        onClick={choose("remove")}
        className={otherButtonStyle}
      >
        Remove from team
      </button>
      <button type="button" onClick={onClose} className={otherButtonStyle}>
        Cancel
      </button>
    </div>
  );
}
