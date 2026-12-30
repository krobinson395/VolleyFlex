import { POSITIONS, type Position } from "@/matching/types";
import { CHOICE_LABELS } from "../entry";
import { openPlaces, teamCountOf, type Placed, type TeamPlace } from "../teams";
import { PlayerName } from "./player-name";
import { subheadingStyle } from "./styles";

interface Props {
  players: ({ name: string } & Placed)[];
  /** The heading when there is one team. Nothing may hint at others then. */
  onlyTeamTitle: string;
  /** Shown first, when the players have changed since. */
  warning: string | false;
}

/** The finished teams, or the one lineup, as both the host and players see them. */
export function Lineups({ players, onlyTeamTitle, warning }: Props) {
  const placed = players.flatMap(({ name, placement }) =>
    placement ? [{ name, ...placement }] : [],
  );
  const teams = [...new Set(placed.map(({ team }) => team))].sort((a, b) => a - b);
  const isOnlyTeam = teamCountOf(players) === 1;
  const unplaced = players.filter(({ placement }) => !placement);
  return (
    <>
      {warning && <p className="border-l-4 border-accent pl-3 font-medium">{warning}</p>}
      {teams.map((team) => {
        const members = placed.filter((player) => player.team === team);
        const subs = members.filter(({ isSub }) => isSub);
        return (
          <section key={team} className="flex flex-col gap-3">
            <h2 className={subheadingStyle}>
              {isOnlyTeam ? onlyTeamTitle : `Team ${team}`}
            </h2>
            <PlayersByPosition
              players={members.filter(({ isSub }) => !isSub)}
              open={openPlaces(members)}
            />
            {subs.length > 0 && (
              <>
                <h3 className="font-semibold">Subs</h3>
                <PlayersByPosition players={subs} />
              </>
            )}
          </section>
        );
      })}
      {unplaced.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className={subheadingStyle}>Not placed yet</h2>
          <ul>
            {unplaced.map(({ name }, index) => (
              <li key={index}>
                <PlayerName name={name} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function PlayersByPosition({
  players,
  open = [],
}: {
  players: ({ name: string } & TeamPlace)[];
  /** Places that nobody has. */
  open?: Position[];
}) {
  return (
    <dl className="flex flex-col gap-1">
      {POSITIONS.map((position) => {
        const names = players.filter((player) => player.position === position);
        const openHere = open.filter((place) => place === position);
        if (names.length + openHere.length === 0) return null;
        return (
          // Names go beside the position, or below it when the text is large.
          <div key={position} className="flex flex-wrap gap-x-4">
            <dt className="w-20 py-1 leading-relaxed text-muted">
              {CHOICE_LABELS[position]}
            </dt>
            <dd className="min-w-0 flex-[1_1_10rem]">
              <ul>
                {names.map(({ name }, index) => (
                  <li key={index}>
                    <PlayerName name={name} isBold />
                  </li>
                ))}
                {openHere.map((_, index) => (
                  <li key={`open-${index}`} className="py-1 leading-relaxed text-accent">
                    Open
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
