import type { ReactNode } from "react";
import { POSITIONS, type Position } from "@/matching/types";
import { CHOICE_LABELS } from "../entry";
import { openPlaces, teamCountOf, type Placed } from "../teams";
import { PlayerName } from "./player-name";
import { subheadingStyle, warningStyle } from "./styles";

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
      {warning && <p className={warningStyle}>{warning}</p>}
      {teams.map((team) => {
        const members = placed.filter((player) => player.team === team);
        const open = openPlaces(members).map((position) => ({
          position,
          isSub: false,
          name: null,
        }));
        return (
          <Lineup
            key={team}
            title={isOnlyTeam ? onlyTeamTitle : `Team ${team}`}
            places={[...members, ...open]}
          />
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

interface Place {
  position: Position;
  isSub: boolean;
  /** `null` for an open place. */
  name: string | null;
  /** What else to show below the name. */
  details?: ReactNode;
}

/** One lineup. At each position, the places stay in the order they are given. */
export function Lineup({ title, places }: { title: string; places: Place[] }) {
  const subs = places.filter(({ isSub }) => isSub);
  return (
    <section className="flex flex-col gap-3">
      <h2 className={subheadingStyle}>{title}</h2>
      <PlacesByPosition places={places.filter(({ isSub }) => !isSub)} />
      {subs.length > 0 && (
        <>
          <h3 className="font-semibold">Subs</h3>
          <PlacesByPosition places={subs} />
        </>
      )}
    </section>
  );
}

function PlacesByPosition({ places }: { places: Place[] }) {
  return (
    <dl className="flex flex-col gap-1">
      {POSITIONS.map((position) => {
        const placesHere = places.filter((place) => place.position === position);
        if (placesHere.length === 0) return null;
        return (
          // Names go beside the position, or below it when the text is large.
          <div key={position} className="flex flex-wrap gap-x-4">
            <dt className="w-20 py-1 leading-relaxed text-muted">
              {CHOICE_LABELS[position]}
            </dt>
            <dd className="min-w-0 flex-[1_1_10rem]">
              <ul>
                {placesHere.map(({ name, details }, index) =>
                  name === null ? (
                    <li key={index} className="py-1 leading-relaxed text-accent">
                      Open
                    </li>
                  ) : (
                    <li key={index}>
                      <PlayerName name={name} isBold />
                      {details}
                    </li>
                  ),
                )}
              </ul>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
