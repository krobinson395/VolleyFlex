import { Lineup } from "@/pickup/screens/lineups";
import { subheadingStyle, warningStyle } from "@/pickup/screens/styles";
import { hasSubs } from "../answers";
import type { Game } from "../games";
import {
  describeCaptainsChange,
  describeOwnPlace,
  describeReason,
  FORMER_PLAYER,
  RESULT_LABELS,
  type ListedPlace,
} from "../lineups";
import { Choices } from "./choices";

interface Props {
  game: Game;
  lineup: ListedPlace[];
}

/** The reader's own place, and why they have it. */
export function OwnPlace({ game, lineup }: Props) {
  const { myPlace, myAnswer } = game;
  const absence =
    describeCaptainsChange(game) ??
    (myAnswer
      ? "You said you can't come."
      : "You didn't answer before the lineup was generated.");
  return (
    <div>
      <h2 className={subheadingStyle}>{describeOwnPlace(myPlace)}</h2>
      <p>{myPlace ? describeReason(myPlace, lineup.length) : absence}</p>
    </div>
  );
}

/** What the captain can still do something about. The database only says so before the start. */
export function LineupNotes({ game }: { game: Game }) {
  const canChange = game.isCaptain && !game.hasStarted;
  return (
    <>
      {canChange && game.lineup?.some(({ isOpen }) => isOpen) && (
        <p className={warningStyle}>
          Someone in this lineup has left the team. Fill the open place, or work the lineup
          out again.
        </p>
      )}
      {game.haveNumbersChanged && (
        <p className={warningStyle}>
          Miss points have changed since this lineup was made. You can work it out again.
        </p>
      )}
    </>
  );
}

/** Who plays where, for everyone on the team. */
export function TeamLineup({ game, lineup }: Props) {
  return (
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
  );
}
