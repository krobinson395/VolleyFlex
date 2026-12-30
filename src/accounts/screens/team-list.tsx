import { nameBoxStyle, otherButtonStyle, subheadingStyle } from "@/pickup/screens/styles";
import { describePlayerCount, teamPath, type TeamSummary } from "../teams";
import { CarefulLink } from "./careful-link";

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
          {teams.map(({ id, name, playerCount, isCaptain }) => (
            <li key={id}>
              <p className={nameBoxStyle}>
                <CarefulLink href={teamPath(id)} className="font-semibold underline">
                  <bdi>{name}</bdi>
                </CarefulLink>
              </p>
              <p className="flex flex-wrap gap-x-4 text-muted">
                <span>{describePlayerCount(playerCount)}</span>
                {isCaptain && <span>Captain</span>}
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
