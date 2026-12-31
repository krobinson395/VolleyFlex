"use client";

import { cancelGame } from "../game-actions";
import type { Game } from "../games";
import { ChangeGameForm } from "./game-form";
import { Opening } from "./opening";
import { Question } from "./question";

interface Props {
  userId: string;
  game: Game;
  /** Where the team has played, to suggest. */
  places: string[];
}

/** What the captain can do with a game, until it starts or is cancelled. */
export function GameTools({ userId, game, places }: Props) {
  return (
    <div className="flex flex-col items-start gap-4">
      <Opening label="Change game">
        {(close) => (
          <div className="w-full">
            <ChangeGameForm
              userId={userId}
              game={game}
              places={places}
              onClose={close}
            />
          </div>
        )}
      </Opening>
      <Opening label="Cancel game">
        {(close) => (
          <Question
            confirm={() => cancelGame(userId, game.id)}
            onClose={close}
            labels={{ yes: "Yes, cancel it", waiting: "Cancelling…", no: "Keep the game" }}
            todo="cancel the game"
            outcome="the game wasn't cancelled"
          >
            <p>
              Cancel this game? It stays on the schedule, marked as cancelled. This
              can&apos;t be undone.
            </p>
          </Question>
        )}
      </Opening>
    </div>
  );
}
