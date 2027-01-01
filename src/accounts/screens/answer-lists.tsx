import { PlayerName } from "@/pickup/screens/player-name";
import { subheadingStyle } from "@/pickup/screens/styles";
import { hasSubs, type ComingPlayer } from "../answers";
import { takesAnswers, type Game } from "../games";
import { FORMER_PLAYER, hasLocked } from "../lineups";
import { Choices } from "./choices";

interface Props {
  game: Game;
}

/** Who is coming to a game, for everyone on the team. A lineup takes its place. */
export function ComingList({ game }: Props) {
  if (game.lineup || (game.coming.length === 0 && hasLocked(game))) return null;
  return <PlayerList title="Coming" players={game.coming} game={game} />;
}

/** Everyone else on the team. Once a game that has locked starts, they aren't shown anymore. */
export function OtherLists({ game }: Props) {
  const { notComing, noAnswer, hasStarted } = game;
  const showsNotComing = notComing.length > 0 && !(hasLocked(game) && hasStarted);
  return (
    <>
      {showsNotComing && <PlayerList title="Not coming" players={notComing} game={game} />}
      {noAnswer.length > 0 && (
        <PlayerList
          title={takesAnswers(game) ? "No answer yet" : "No answer"}
          players={noAnswer}
          game={game}
        />
      )}
    </>
  );
}

interface ListProps extends Props {
  title: string;
  players: ComingPlayer[];
}

function PlayerList({ title, players, game }: ListProps) {
  return (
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
              <Choices player={player} showsSubs={hasSubs(game.playerCount)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
