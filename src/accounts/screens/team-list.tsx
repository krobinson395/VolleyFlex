import { PlayerName } from "@/pickup/screens/player-name";
import { mainButtonStyle, otherButtonStyle, subheadingStyle } from "@/pickup/screens/styles";
import { describeAnswer } from "../answers";
import { describeStart, gamePath } from "../games";
import { describePlayerCount, type TeamSummary } from "../teams";
import { timeZoneLabel } from "../time-zones";
import { CarefulLink } from "./careful-link";
import { TeamLink } from "./team-link";

/** The teams someone is on, for their dashboard. */
export function TeamList({ teams }: { teams: TeamSummary[] }) {
  const hasSeveralZones = new Set(teams.map((team) => team.timeZone)).size > 1;
  return (
    <section className="flex flex-col items-start gap-5">
      <h2 className={subheadingStyle}>Your teams</h2>
      {teams.length === 0 ? (
        <p>
          You&apos;re not on a team yet. Create one, or open the invite link from your
          captain.
        </p>
      ) : (
        <ul className="flex w-full flex-col gap-6">
          {teams.map((team) => (
            <li key={team.id}>
              <TeamLink team={team} />
              <p className="flex flex-wrap gap-x-4 text-muted">
                <span>{describePlayerCount(team.playerCount)}</span>
                {team.isCaptain && <span>Captain</span>}
              </p>
              <NextGame team={team} namesZone={hasSeveralZones} />
            </li>
          ))}
        </ul>
      )}
      <CarefulLink
        href="/account/teams/new"
        className={teams.length === 0 ? mainButtonStyle : otherButtonStyle}
      >
        Create a team
      </CarefulLink>
    </section>
  );
}

function NextGame({ team, namesZone }: { team: TeamSummary; namesZone: boolean }) {
  const { nextGame: game, timeZone } = team;
  if (!game) return <p className="text-muted">No games coming up</p>;
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span>Next game</span>
        <CarefulLink
          href={gamePath(team.id, game.id)}
          // The padding makes it high enough to tap.
          className="py-1 font-semibold underline"
        >
          {describeStart(game, timeZone)}
        </CarefulLink>
      </p>
      <div className="text-muted">
        <PlayerName name={game.location} />
        {game.opponent && <PlayerName before="vs. " name={game.opponent} />}
        {namesZone && <p>Time zone: {timeZoneLabel(timeZone)}</p>}
      </div>
      <p className="font-medium">{describeAnswer(game.isComing)}</p>
    </>
  );
}
