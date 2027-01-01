import { FULL_LINEUP, MIN_PLAYERS, PLACES } from "@/matching/rules";
import { POSITIONS } from "@/matching/types";
import { CHOICE_LABELS, type Choices } from "@/pickup/entry";
import type { GameChoices } from "./answers";
// Only types, because that module can't run in a browser.
import type { Numbers, Place } from "./lineups";

/**
 * What the captain's form for a lineup says and offers, both in the browser and on the server. See
 * "Changing the lineup, in part 2" in docs/design/lineups.md.
 */

/** Someone on the team, as the form starts with them. */
export interface DraftPlayer extends Numbers {
  id: string;
  name: string;
  isYou: boolean;
  isComing: boolean;
  place: Place | null;
  isPlaceChosen: boolean;
  /** If they answered that they're coming. */
  answer: GameChoices | null;
  /** If the captain added them. */
  addedChoices: Choices | null;
  /** What the lineup was made with, if they are in it. */
  madeWith: Numbers | null;
}

/** What the database gives the captain while the lineup can be changed. */
export interface LineupDraft {
  /** `null` while there is no lineup, and no stored "no lineup". */
  version: string | null;
  /** Everyone on the team, by when they joined. */
  players: DraftPlayer[];
}

/** What is published about someone who is coming. */
export interface SentPlayer extends Numbers {
  playerId: string;
  position: Place["position"] | null;
  isSub: boolean;
  isPlaceChosen: boolean;
  /** `null` for someone who has their own answer. */
  firstChoice: Choices["firstChoice"] | null;
  secondChoice: Choices["secondChoice"];
}

/** Whether there can be a lineup with this many players. */
export const isEnough = (comingCount: number) => comingCount >= MIN_PLAYERS;

/** Such as "Only 4 players are coming". */
function describeFew(comingCount: number, isOver = false): string {
  const who =
    comingCount === 0
      ? "Nobody"
      : `Only ${comingCount} ${comingCount === 1 ? "player" : "players"}`;
  const verb = isOver ? (comingCount > 1 ? "were" : "was") : comingCount > 1 ? "are" : "is";
  return `${who} ${verb} coming`;
}

/** Such as "Only 4 players are coming, and it takes 5." */
export const describeTooFew = (comingCount: number, isOver = false) =>
  `${describeFew(comingCount, isOver)}, and it takes ${MIN_PLAYERS}.`;

/** When others changed their answers before the captain said yes to generating the lineup. */
export const describeTooFewByNow = (comingCount: number) =>
  `${describeFew(comingCount)} by now, and it takes ${MIN_PLAYERS}. Nothing was generated.`;

/** Who the lineup is for if it's generated now. Only for enough players. */
export function describeTurnout(comingCount: number, noAnswerCount: number): string {
  const coming = `${comingCount} players are coming.`;
  if (noAnswerCount === 0) return coming;
  const verbs = noAnswerCount === 1 ? ["hasn't", "counts"] : ["haven't", "count"];
  return `${coming} ${noAnswerCount} ${verbs[0]} answered, and ${verbs[1]} as not coming.`;
}

/** The positions that a lineup with this many players has. With too few, those for 5. */
const positionsFor = (comingCount: number) =>
  POSITIONS.filter(
    (position) => PLACES[position].minAttending <= Math.max(comingCount, MIN_PLAYERS),
  );

/** The places that someone can have with this many players, in the order of the list. */
export function placesFor(comingCount: number): Place[] {
  const positions = positionsFor(comingCount);
  const subs =
    comingCount > FULL_LINEUP ? positions.filter((position) => PLACES[position].maxSubs > 0) : [];
  return [
    ...positions.map((position) => ({ position, isSub: false })),
    ...subs.map((position) => ({ position, isSub: true })),
  ];
}

export const isSamePlace = (a: Place | null, b: Place | null) =>
  a?.position === b?.position && a?.isSub === b?.isSub;

/** The same players, without the places that there aren't with this many. */
export function dropMissingPlaces<Player extends { place: Place | null }>(
  coming: Player[],
): Player[] {
  const places = placesFor(coming.length);
  return coming.map((player) =>
    places.some((place) => isSamePlace(place, player.place)) ? player : { ...player, place: null },
  );
}

/** Such as "A, B and C". */
const joinWords = (words: string[]) =>
  words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words.join("");

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? "" : "s"}`;

/** How many players each position takes, or how many are coming if that isn't enough. */
export function describeNeeded(comingCount: number): string {
  if (!isEnough(comingCount)) return describeTooFew(comingCount);
  const starters = positionsFor(comingCount).map(
    (position) => `${PLACES[position].starters} ${CHOICE_LABELS[position]}`,
  );
  const subs = comingCount - FULL_LINEUP;
  const needed = [...starters, ...(subs > 0 ? [count(subs, "sub")] : [])];
  return `${comingCount} players are coming: ${joinWords(needed)}.`;
}

/**
 * What doesn't fit yet (LOCK-7), one line for each. Nothing if it can be published. The database
 * checks the same rules again.
 */
export function findProblems(coming: { name: string; place: Place | null }[]): string[] {
  if (!isEnough(coming.length)) return [];
  const taken = (place: Place) =>
    coming.filter((player) => isSamePlace(player.place, place)).length;

  const starters = positionsFor(coming.length).flatMap((position) => {
    const missing = PLACES[position].starters - taken({ position, isSub: false });
    const label = CHOICE_LABELS[position];
    if (missing > 0) return [`${label} needs ${count(missing, "more player")}.`];
    return missing < 0 ? [`${label} has ${count(-missing, "player")} too many.`] : [];
  });
  const subs = POSITIONS.flatMap((position) => {
    const extra = taken({ position, isSub: true }) - PLACES[position].maxSubs;
    return extra > 0 ? [`${CHOICE_LABELS[position]} has ${count(extra, "sub")} too many.`] : [];
  });
  const names = coming.filter(({ place }) => !place).map(({ name }) => name);
  const verb = names.length === 1 ? "has" : "have";
  return [
    ...starters,
    ...subs,
    ...(names.length > 0 ? [`${joinWords(names)} ${verb} no place yet.`] : []),
  ];
}
