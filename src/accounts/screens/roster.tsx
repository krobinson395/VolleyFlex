import { PlayerName } from "@/pickup/screens/player-name";
import { otherButtonStyle, subheadingStyle } from "@/pickup/screens/styles";
import { managePath, tabPath, type Team } from "../teams";
import { CarefulLink } from "./careful-link";

/** What the tab "Roster" shows. */
export function Roster({ team }: { team: Team }) {
  return (
    <section className="flex flex-col items-start gap-5">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
        <h2 className={subheadingStyle}>Players ({team.players.length})</h2>
        {/* The page doesn't update by itself. This names the tab, because the page opens on
            the other one if the first game was added since. */}
        <a href={tabPath(team.id, "roster")} className="underline">
          Refresh
        </a>
      </div>
      <ul className="flex w-full flex-col gap-1">
        {team.players.map(({ name, isCaptain, isYou }, index) => (
          <li key={index} className="flex flex-wrap items-baseline gap-x-4">
            <div className="min-w-0">
              <PlayerName name={name} isBold />
            </div>
            {isCaptain && <span className="text-muted">Captain</span>}
            {isYou && <span className="text-muted">You</span>}
          </li>
        ))}
      </ul>
      <CarefulLink href={managePath(team.id)} className={otherButtonStyle}>
        Manage team
      </CarefulLink>
    </section>
  );
}
