import { PlayerName } from "@/pickup/screens/player-name";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { describeAnswer } from "../answers";
import { describeStart, gamePath, newGamePath, type ListedGame } from "../games";
import type { Team } from "../teams";
import { CarefulLink } from "./careful-link";

interface Props {
  team: Team;
  /** By their start. */
  games: ListedGame[];
}

/** What the tab "Schedule" shows. */
export function GameList({ team, games }: Props) {
  const past = games.filter((game) => game.hasStarted).reverse();
  return (
    <section className="flex flex-col items-start gap-5">
      {team.isCaptain && (
        <CarefulLink href={newGamePath(team.id)} className={otherButtonStyle}>
          Add a game
        </CarefulLink>
      )}
      {games.length === 0 && <p>No games yet.</p>}
      <Games team={team} games={games.filter((game) => !game.hasStarted)} />
      {past.length > 0 && (
        <details className="w-full">
          <summary className="w-fit cursor-pointer py-1 font-semibold">Past games</summary>
          <div className="pt-3">
            <Games team={team} games={past} />
          </div>
        </details>
      )}
    </section>
  );
}

function Games({ team, games }: Props) {
  if (games.length === 0) return null;
  return (
    <ul className="flex w-full flex-col gap-3">
      {games.map((game) => (
        <li key={game.id}>
          <p className="flex flex-wrap items-baseline gap-x-4">
            <CarefulLink
              href={gamePath(team.id, game.id)}
              // The padding makes it high enough to tap.
              className="py-1 font-semibold underline"
            >
              {describeStart(game, team.timeZone)}
            </CarefulLink>
            {game.isCancelled && <span className="font-medium text-danger">Cancelled</span>}
          </p>
          <div className="text-muted">
            <PlayerName name={game.location} />
            {game.opponent && <PlayerName before="vs. " name={game.opponent} />}
          </div>
          {!game.isCancelled && !game.hasStarted && (
            <p className="flex flex-wrap gap-x-4">
              <span className="font-medium">{describeAnswer(game.isComing)}</span>
              <span className="text-muted">{game.comingCount} coming</span>
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
