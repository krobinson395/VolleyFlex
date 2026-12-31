import type { ReactNode } from "react";
import { describeChoices } from "@/pickup/entry";
import { PlayerName } from "@/pickup/screens/player-name";
import { subheadingStyle } from "@/pickup/screens/styles";
import { hasSubs, type ComingPlayer, type GameChoices } from "../answers";
import { takesAnswers, type Game } from "../games";
import { FORMER_PLAYER, hasLocked } from "../lineups";

/**
 * Who is coming to a game and who isn't, for everyone on the team. A lineup takes the place of
 * "Coming". Once a game that has locked starts, "Not coming" goes too.
 */
export function AnswerLists({ game }: { game: Game }) {
  const { coming, notComing, noAnswer, playerCount, lineup, hasStarted } = game;
  const showsComing = !lineup && (coming.length > 0 || !hasLocked(game));
  const showsNotComing = notComing.length > 0 && !(hasLocked(game) && hasStarted);
  const list = (title: string, players: ComingPlayer[]) => (
    <section className="flex flex-col gap-2">
      <h2 className={subheadingStyle}>
        {title} ({players.length})
      </h2>
      {players.length === 0 ? (
        <p>Nobody yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {players.map((player, index) => (
            <li key={index}>
              <div className="flex flex-wrap items-baseline gap-x-4">
                <div className="min-w-0">
                  <PlayerName name={player.name ?? FORMER_PLAYER} isBold />
                </div>
                {player.isYou && <span className="text-muted">You</span>}
              </div>
              <Choices player={player} showsSubs={hasSubs(playerCount)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <>
      {showsComing && list("Coming", coming)}
      {showsNotComing && list("Not coming", notComing)}
      {noAnswer.length > 0 && list(takesAnswers(game) ? "No answer yet" : "No answer", noAnswer)}
    </>
  );
}

interface ChoicesProps {
  player: Partial<GameChoices>;
  showsSubs: boolean;
  /** What they got, in a lineup. */
  children?: ReactNode;
}

/** What someone chose. The database only gives it to the captain. */
export function Choices({ player, showsSubs, children }: ChoicesProps) {
  const { firstChoice, secondChoice = null, willingToSub } = player;
  if (!firstChoice) return null;
  return (
    <div className="text-muted">
      <p>{describeChoices({ firstChoice, secondChoice })}</p>
      {showsSubs && willingToSub && <p>Willing to be a sub</p>}
      {children && <p>{children}</p>}
    </div>
  );
}
