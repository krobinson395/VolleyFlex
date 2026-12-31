import { MAX_PLAYERS, MIN_PLAYERS } from "@/matching/rules";
import { warningStyle } from "@/pickup/screens/styles";

/** Says that a team has too few players, or no place for another one. */
export function TeamSize({ playerCount }: { playerCount: number }) {
  const missing = MIN_PLAYERS - playerCount;
  return (
    <>
      {missing > 0 && (
        <p className={warningStyle}>
          This team is incomplete. It needs {missing} more{" "}
          {missing === 1 ? "player" : "players"}.
        </p>
      )}
      {playerCount >= MAX_PLAYERS && <p className="font-medium">This team is full.</p>}
    </>
  );
}
