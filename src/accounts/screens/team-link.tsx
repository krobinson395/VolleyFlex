import { nameBoxStyle } from "@/pickup/screens/styles";
import { teamPath, type TeamSummary } from "../teams";
import { CarefulLink } from "./careful-link";

interface Props {
  team: Pick<TeamSummary, "id" | "name">;
  href?: string;
}

/** The name of a team, as a link to its page or one of the others about it. */
export function TeamLink({ team, href = teamPath(team.id) }: Props) {
  return (
    <p className={nameBoxStyle}>
      <CarefulLink href={href} className="font-semibold underline">
        <bdi>{team.name}</bdi>
      </CarefulLink>
    </p>
  );
}
