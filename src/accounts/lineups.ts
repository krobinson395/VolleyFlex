import { PLACES } from "@/matching/rules";
import { POSITIONS, type Choice, type Placement } from "@/matching/types";
import { CHOICE_LABELS } from "@/pickup/entry";
import { describePlace } from "@/pickup/teams";
import {
  describeAnswer,
  type Answer,
  type ComingPlayer,
  type GameChoices,
} from "./answers";
import { describeTooFew } from "./lineup-form";

/** Lineups, and what the pages say about them. See docs/design/lineups.md. */

/**
 * "published" and "none" once a game has locked. Until then "waiting" while it should have, or
 * "off" if games don't lock by themselves. `null` for any other game.
 */
export type LineupState = "published" | "none" | "waiting" | "off" | null;

/** Which of their choices someone got. "moved_up_choice" is a second one that counted as first. */
export type Result =
  | "first_choice"
  | "moved_up_choice"
  | "second_choice"
  | "neither_choice"
  | "fill_alone";

/** Someone's place in a lineup. */
export type Place = Pick<Placement, "position" | "isSub">;

/** The reader's own place, on the page of a game. */
export type OwnPlace = Place &
  GameChoices & {
    result: Result;
    /** Whether the captain added them, or chose this place for them. */
    isAdded: boolean;
    isPlaceChosen: boolean;
  };

/** A place as everyone sees it. The captain also gets the choices and the result. */
export type ListedPlace = Place & ComingPlayer & { isOpen: boolean; result?: Result };

/** What the lists of games say about a lineup. */
export interface LineupSummary {
  lineupState: LineupState;
  /** `null` for a reader who isn't in it. */
  myPlace: Place | null;
}

/** Instead of the name of someone who has deleted their account. */
export const FORMER_PLAYER = "Former player";

export const hasLocked = ({ lineupState }: Pick<LineupSummary, "lineupState">) =>
  lineupState === "published" || lineupState === "none";

/** What a reader is told about their own place once there is a lineup. */
export const describeOwnPlace = (place: Place | null): string =>
  place ? describePlace({ ...place, team: 1 }, true) : "You're not playing";

/** What the lists of games say about the reader: their answer, and then their place. */
export function describeStanding({
  lineupState,
  myPlace,
  isComing,
}: LineupSummary & { isComing: boolean | null }): string {
  if (lineupState === "none") return "No lineup";
  return lineupState === "published" ? describeOwnPlace(myPlace) : describeAnswer(isComing);
}

/** What the captain sees about what someone got. Nothing if they chose Fill alone. */
export const RESULT_LABELS: Record<Result, string | null> = {
  first_choice: "Got first choice",
  moved_up_choice: "Got second choice, which counted as first",
  second_choice: "Got second choice",
  neither_choice: "Got neither choice",
  fill_alone: null,
};

/**
 * Why someone has their place (LOCK-8), only for them. `placeCount` is how many places the
 * lineup has, also open ones.
 */
export function describeReason(place: OwnPlace, placeCount: number): string {
  const reason = describeResult(place, placeCount);
  if (!place.isSub) return reason;
  const shared = "There are more than 7 players, so some share a position.";
  return [reason, shared, ...(place.willingToSub ? ["You offered to be a sub."] : [])].join(" ");
}

const WAS_ADDED = "Your captain added you to this game.";

function describeResult(
  { result, firstChoice, secondChoice, isAdded, isPlaceChosen }: OwnPlace,
  placeCount: number,
): string {
  if (result !== "first_choice") {
    if (isAdded && firstChoice === "fill") return WAS_ADDED;
    if (isPlaceChosen) return "Your captain chose this place for you.";
  }
  const isMissing = (choice: Choice | null) =>
    choice !== null && choice !== "fill" && placeCount < PLACES[choice].minAttending;
  const missing = POSITIONS.filter(
    (position) => [firstChoice, secondChoice].includes(position) && isMissing(position),
  );
  const labels = missing.map((position) => CHOICE_LABELS[position]).join(" or ");
  const thereIsNone = `There's no ${labels} with ${placeCount} players`;

  switch (result) {
    case "first_choice":
      return "This is your first choice.";
    case "moved_up_choice":
      return `${thereIsNone}, so your second choice counted as your first.`;
    case "second_choice":
      if (isMissing(firstChoice)) return `${thereIsNone}, and your second choice was full.`;
      if (isMissing(secondChoice)) {
        return `Your first choice was full. ${thereIsNone}, so your second choice counted as Fill.`;
      }
      return secondChoice === "fill"
        ? "Your first choice was full, and you chose Fill as your second."
        : "Second choice: your first choice was full.";
    case "neither_choice":
      return "Both of your choices were full. You have a better chance next time.";
    case "fill_alone":
      return firstChoice === "fill"
        ? "You chose Fill, so you can play anywhere."
        : `${thereIsNone}, so you counted as Fill.`;
  }
}

/** Why there is no lineup. Once the game has started, that is how it was. */
export const describeNoLineup = (comingCount: number, hasStarted: boolean): string =>
  `No lineup. ${describeTooFew(comingCount, hasStarted)}`;

/**
 * For a game that has locked: what the reader is told if the captain changed whether they are
 * coming. `null` if it's still what they answered.
 */
export function describeCaptainsChange({
  coming,
  myAnswer,
}: {
  coming: ComingPlayer[];
  myAnswer: Answer | null;
}): string | null {
  const isIn = coming.some(({ isYou }) => isYou);
  if (isIn === (myAnswer?.isComing ?? false)) return null;
  return isIn ? WAS_ADDED : "Your captain marked you as not coming.";
}

/** Someone's numbers this season, from the games that have started. */
export interface Numbers {
  missPoints: number;
  subAppearances: number;
}

/** Such as "3 miss points, sub 2 times". */
export function describeNumbers({ missPoints, subAppearances: subs }: Numbers): string {
  const points = `${missPoints} miss ${missPoints === 1 ? "point" : "points"}`;
  if (subs === 0) return `${points}, never a sub`;
  return `${points}, sub ${subs} ${subs === 1 ? "time" : "times"}`;
}
