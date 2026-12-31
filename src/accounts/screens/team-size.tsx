import { MAX_PLAYERS, MIN_PLAYERS } from "@/matching/rules";
import { otherButtonStyle, warningStyle } from "@/pickup/screens/styles";
import { CarefulLink } from "./careful-link";

interface Props {
  playerCount: number;
  /** Where the reader can invite players, if that is on another page. */
  invitesAt?: string;
}

/** Says that a team has too few players, or no place for another one. */
export function TeamSize({ playerCount, invitesAt }: Props) {
  const missing = MIN_PLAYERS - playerCount;
  return (
    <>
      {missing > 0 && (
        <div className="flex flex-col items-start gap-4">
          <p className={warningStyle}>
            This team is incomplete. It needs {missing} more{" "}
            {missing === 1 ? "player" : "players"}.
          </p>
          {invitesAt && (
            <CarefulLink href={invitesAt} className={otherButtonStyle}>
              Invite players
            </CarefulLink>
          )}
        </div>
      )}
      {playerCount >= MAX_PLAYERS && <p className="font-medium">This team is full.</p>}
    </>
  );
}
