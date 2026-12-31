import { nameBoxStyle } from "@/pickup/screens/styles";
import { teamPath, type TeamSummary } from "../teams";
import { CarefulLink } from "./careful-link";

/** The name of a team, as a link to its page. */
export function TeamLink({ team }: { team: TeamSummary }) {
  return (
    <p className={nameBoxStyle}>
      <CarefulLink href={teamPath(team.id)} className="font-semibold underline">
        <bdi>{team.name}</bdi>
      </CarefulLink>
    </p>
  );
}
