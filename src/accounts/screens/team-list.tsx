import { otherButtonStyle, subheadingStyle } from "@/pickup/screens/styles";
import { describePlayerCount, type TeamSummary } from "../teams";
import { CarefulLink } from "./careful-link";
import { TeamLink } from "./team-link";

/** The teams someone is on, for their account page. */
export function TeamList({ teams }: { teams: TeamSummary[] }) {
  return (
    <section className="flex flex-col items-start gap-5">
      <h2 className={subheadingStyle}>Your teams</h2>
      {teams.length === 0 ? (
        <p>
          You&apos;re not on a team yet. Create one, or open the invite link from your
          captain.
        </p>
      ) : (
        <ul className="flex w-full flex-col gap-3">
          {teams.map((team) => (
            <li key={team.id}>
              <TeamLink team={team} />
              <p className="flex flex-wrap gap-x-4 text-muted">
                <span>{describePlayerCount(team.playerCount)}</span>
                {team.isCaptain && <span>Captain</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
      <CarefulLink href="/account/teams/new" className={otherButtonStyle}>
        Create a team
      </CarefulLink>
    </section>
  );
}
