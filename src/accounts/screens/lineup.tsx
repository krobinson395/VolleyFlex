import { Lineup } from "@/pickup/screens/lineups";
import { subheadingStyle, warningStyle } from "@/pickup/screens/styles";
import { hasSubs } from "../answers";
import type { Game } from "../games";
import {
  describeOwnPlace,
  describeReason,
  FORMER_PLAYER,
  RESULT_LABELS,
  type ListedPlace,
} from "../lineups";
import { Choices } from "./answer-lists";

interface Props {
  game: Game;
  lineup: ListedPlace[];
}

/** The reader's own place, and why they have it. */
export function OwnPlace({ game: { myPlace, myAnswer }, lineup }: Props) {
  const absence = myAnswer
    ? "You said you can't come."
    : "You didn't answer before answers closed.";
  return (
    <div>
      <h2 className={subheadingStyle}>{describeOwnPlace(myPlace)}</h2>
      <p>{myPlace ? describeReason(myPlace, lineup.length) : absence}</p>
    </div>
  );
}

/** Who plays where, for everyone on the team. */
export function TeamLineup({ game, lineup }: Props) {
  return (
    <>
      {game.isCaptain && !game.hasStarted && lineup.some(({ isOpen }) => isOpen) && (
        <p className={warningStyle}>Someone in this lineup has left the team.</p>
      )}
      <Lineup
        title="Lineup"
        places={lineup.map((place) => ({
          position: place.position,
          isSub: place.isSub,
          name: place.isOpen ? null : (place.name ?? FORMER_PLAYER),
          details: (
            <Choices player={place} showsSubs={hasSubs(game.playerCount)}>
              {place.result && RESULT_LABELS[place.result]}
            </Choices>
          ),
        }))}
      />
    </>
  );
}
