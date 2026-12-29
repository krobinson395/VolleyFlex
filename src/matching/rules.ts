/** The numbers and definitions in docs/MATCHING.md that the engine shares. */
import type { Choice, Player, Position } from "./types";

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 14;
/** Subs, and the bonus for volunteering, only exist above this many players. */
export const FULL_LINEUP = 7;

/** The "Lineup places" table and the sub limits in M-2. */
export const PLACES: Record<
  Position,
  { starters: number; maxSubs: number; minAttending: number }
> = {
  setter: { starters: 1, maxSubs: 0, minAttending: MIN_PLAYERS },
  outside: { starters: 2, maxSubs: 3, minAttending: MIN_PLAYERS },
  middle: { starters: 2, maxSubs: 3, minAttending: MIN_PLAYERS },
  opposite: { starters: 1, maxSubs: 1, minAttending: 6 },
  libero: { starters: 1, maxSubs: 1, minAttending: 7 },
};

/** M-6: added to the priority of a player who is willing to be a sub. */
export const VOLUNTEER_BONUS = 4;
/** M-7 step 3: taken off the score for each sub who did not volunteer. */
export const UNWILLING_SUB_PENALTY = 4;

/** Miss points added after a game, from "How a result counts". */
export const SECOND_CHOICE_MISS_POINTS = 1;
export const NEITHER_CHOICE_MISS_POINTS = 3;

/** A player's choices once M-5 has replaced any that aren't in the lineup. */
export interface GameChoices {
  /** `null` when the player counts as Fill alone. */
  first: Position | null;
  second: Choice | null;
  /** Whether `first` was the player's second choice until M-5 moved it up. */
  movedUp: boolean;
}

/** M-5 */
export function choicesForGame(player: Player, attending: number): GameChoices {
  const isMissing = (choice: Choice | null) =>
    choice !== null &&
    choice !== "fill" &&
    attending < PLACES[choice].minAttending;

  const second = isMissing(player.second) ? "fill" : player.second;
  if (player.first !== "fill" && !isMissing(player.first)) {
    return { first: player.first, second, movedUp: false };
  }
  if (second !== null && second !== "fill") {
    return { first: second, second: "fill", movedUp: true };
  }
  return { first: null, second: null, movedUp: false };
}

export type Result =
  | "first choice"
  | "second choice"
  | "neither choice"
  | "fill alone";

/** M-3: a starter and a sub at the same position get the same result. */
export function resultOf(choices: GameChoices, position: Position): Result {
  if (choices.first === null) return "fill alone";
  if (position === choices.first) return "first choice";
  if (choices.second === "fill" || position === choices.second) {
    return "second choice";
  }
  return "neither choice";
}

/** M-6. A bigint, so that it is exact for any miss point total. */
export function priorityOf(player: Player, attending: number): bigint {
  const bonus =
    player.willingToSub && attending > FULL_LINEUP ? VOLUNTEER_BONUS : 0;
  return BigInt(player.missPoints) + BigInt(1 + bonus);
}
