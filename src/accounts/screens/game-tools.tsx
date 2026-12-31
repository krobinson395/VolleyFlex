"use client";

import { otherButtonStyle } from "@/pickup/screens/styles";
import { cancelGame } from "../game-actions";
import { newGamePath, type Game } from "../games";
import { CarefulLink } from "./careful-link";
import { ChangeGameForm } from "./game-form";
import { Opening } from "./opening";
import { Question } from "./question";

interface Props {
  userId: string;
  game: Game;
}

/** What the captain can do on the page of a game. */
export function GameTools({ userId, game }: Props) {
  return (
    <div className="flex flex-col items-start gap-4">
      {!game.hasStarted && !game.isCancelled && (
        <>
          <Opening label="Change game">
            {(close) => (
              <div className="w-full">
                <ChangeGameForm userId={userId} game={game} onClose={close} />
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
        </>
      )}
      <CarefulLink href={newGamePath(game.teamId, game.id)} className={otherButtonStyle}>
        Add another game
      </CarefulLink>
    </div>
  );
}
