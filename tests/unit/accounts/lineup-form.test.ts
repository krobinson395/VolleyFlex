/**
 * What the captain's form says is needed, and which places it offers: LOCK-6 and LOCK-7. See
 * "Changing the lineup, in part 2" in docs/design/lineups.md. How the form works is in
 * tests/e2e/change-lineup*.spec.ts.
 */
import { describe, expect, it } from "vitest";
import type { Position } from "@/matching/types";

type Place = { position: Position; isSub: boolean };
type Player = { name: string; place: Place | null };
/** The names that the site has to use. Nothing else here depends on them. */
type Form = {
  /** The places that someone can have with this many players, in the order of the list. */
  placesFor(comingCount: number): Place[];
  /** What is needed, or with fewer than 5 players how many are coming. */
  describeNeeded(comingCount: number): string;
  /** What doesn't fit yet, one line for each. Empty once the lineup can be published. */
  findProblems(coming: Player[]): string[];
  /** The same players, where a place that doesn't exist with this many is `null`. */
  dropMissingPlaces<P extends { place: Place | null }>(coming: P[]): P[];
};
const MODULE = "@/accounts/lineup-form";
const form = async () => (await import(MODULE)) as Form;

/** A place from "outside" or "outside sub", and none from "-". */
function at(text: string): Place | null {
  const [position, sub] = text.split(" ");
  return position === "-" ? null : { position: position as Position, isSub: sub === "sub" };
}
const NAMES = ["Rowan", "Blake", "Sam", "Ellis", "Juniper", "Marlowe", "Aster", "Bramble", "Clover", "Dahlia", "Elder", "Fern", "Gorse", "Heather"];
/** Players with these places, from "setter, outside, outside sub, -". */
const players = (places: string): Player[] =>
  places.split(", ").map((place, turn) => ({ name: NAMES[turn], place: at(place) }));
const shown = (place: Place | null) => (place ? `${place.position}${place.isSub ? " sub" : ""}` : "-");

const FIVE = "setter, outside, outside, middle, middle";
const SIX = `${FIVE}, opposite`;
const SEVEN = `${SIX}, libero`;
/** One right lineup for each number of players. */
const RIGHT: [number, string][] = [
  [5, FIVE],
  [6, SIX],
  [7, SEVEN],
  [8, `${SEVEN}, outside sub`],
  [9, `${SEVEN}, opposite sub, libero sub`],
  [10, `${SEVEN}, outside sub, outside sub, outside sub`],
  [11, `${SEVEN}, middle sub, middle sub, middle sub, libero sub`],
  [12, `${SEVEN}, outside sub, outside sub, outside sub, middle sub, middle sub`],
  [13, `${SEVEN}, outside sub, outside sub, middle sub, middle sub, opposite sub, libero sub`],
  [14, `${SEVEN}, outside sub, outside sub, outside sub, middle sub, middle sub, opposite sub, libero sub`],
];

describe("LOCK-6 M-2: the places in the list", () => {
  const STARTERS = ["setter", "outside", "middle", "opposite", "libero"];
  const SUBS = ["outside sub", "middle sub", "opposite sub", "libero sub"];
  it.each([
    // With fewer than 5, it's the same list as with 5.
    ...[0, 1, 4, 5].map((count) => [count, STARTERS.slice(0, 3)] as const),
    [6, STARTERS.slice(0, 4)] as const,
    [7, STARTERS] as const,
    ...[8, 9, 14].map((count) => [count, [...STARTERS, ...SUBS]] as const),
  ])("with %i players", async (count, expected) => {
    expect((await form()).placesFor(count).map(shown)).toEqual(expected);
  });
});

describe("LOCK-6 LOCK-13: what is needed", () => {
  const upTo = (count: number, rest: string) => `${count} players are coming: 1 Setter, 2 Outside${rest}`;
  it.each([
    [0, "Nobody is coming, and it takes 5."],
    [1, "Only 1 player is coming, and it takes 5."],
    [2, "Only 2 players are coming, and it takes 5."],
    [4, "Only 4 players are coming, and it takes 5."],
    [5, upTo(5, " and 2 Middle.")],
    [6, upTo(6, ", 2 Middle and 1 Opposite.")],
    [7, upTo(7, ", 2 Middle, 1 Opposite and 1 Libero.")],
    [8, upTo(8, ", 2 Middle, 1 Opposite, 1 Libero and 1 sub.")],
    [9, upTo(9, ", 2 Middle, 1 Opposite, 1 Libero and 2 subs.")],
    [14, upTo(14, ", 2 Middle, 1 Opposite, 1 Libero and 7 subs.")],
  ])("with %i players", async (count, expected) => {
    expect((await form()).describeNeeded(count)).toBe(expected);
  });
});

describe("LOCK-7: what doesn't fit", () => {
  it.each(RIGHT)("nothing, with %i players who all have a right place", async (count, places) => {
    expect(places.split(", ")).toHaveLength(count);
    const { findProblems } = await form();
    expect(findProblems(players(places))).toEqual([]);
    // In another order too
    expect(findProblems(players(places).reverse())).toEqual([]);
  });

  it.each<[what: string, places: string, problems: string[]]>([
    ["a missing and an extra starter", "setter, outside, outside, outside, middle", ["Outside has 1 player too many.", "Middle needs 1 more player."]],
    ["the same the other way around", "setter, outside, middle, middle, middle", ["Outside needs 1 more player.", "Middle has 1 player too many."]],
    ["two of each", "setter, outside, outside, outside, outside", ["Outside has 2 players too many.", "Middle needs 2 more players."]],
    ["two Setters and no Libero", `setter, ${SIX}`, ["Setter has 1 player too many.", "Libero needs 1 more player."]],
    ["someone without a place", "setter, outside, outside, middle, -", ["Middle needs 1 more player.", "Juniper has no place yet."]],
    ["two without one", "-, -, outside, middle, middle", ["Setter needs 1 more player.", "Outside needs 1 more player.", "Rowan and Blake have no place yet."]],
    ["three", "-, -, -, middle, middle", ["Setter needs 1 more player.", "Outside needs 2 more players.", "Rowan, Blake and Sam have no place yet."]],
    ["nobody with a place", "-, -, -, -, -", [
      "Setter needs 1 more player.", "Outside needs 2 more players.", "Middle needs 2 more players.",
      "Rowan, Blake, Sam, Ellis and Juniper have no place yet.",
    ]],
    ["a sub without a place", `${SEVEN}, outside sub, -`, ["Clover has no place yet."]],
    ["a sub instead of a starter", "setter, outside, outside sub, middle, middle, opposite, libero, middle sub", ["Outside needs 1 more player."]],
    ["a starter instead of a sub", `${SEVEN}, opposite`, ["Opposite has 1 player too many."]],
    ["4 subs at Outside", `${SEVEN}, outside sub, outside sub, outside sub, outside sub`, ["Outside has 1 sub too many."]],
    ["5 subs at Middle", `${SEVEN}, middle sub, middle sub, middle sub, middle sub, middle sub`, ["Middle has 2 subs too many."]],
    ["2 subs at Opposite and at Libero", `${SEVEN}, opposite sub, opposite sub, libero sub, libero sub`, ["Opposite has 1 sub too many.", "Libero has 1 sub too many."]],
    // First the starters, then the subs, then who has no place.
    ["everything at once", "-, -, outside, outside, outside, middle, opposite, libero, libero sub, libero sub, middle sub", [
      "Setter needs 1 more player.", "Outside has 1 player too many.", "Middle needs 1 more player.", "Libero has 1 sub too many.",
      "Rowan and Blake have no place yet.",
    ]],
  ])("%s", async (_, places, problems) => {
    expect((await form()).findProblems(players(places))).toEqual(problems);
  });

  it.each([0, 1, 4])("LOCK-13: nothing with %i players, because there are no places then", async (count) => {
    const few = NAMES.slice(0, count);
    const { findProblems } = await form();
    expect(findProblems(few.map((name) => ({ name, place: null })))).toEqual([]);
    expect(findProblems(few.map((name) => ({ name, place: at("outside") })))).toEqual([]);
  });
});

describe("LOCK-6 LOCK-11: places that don't exist anymore with fewer players", () => {
  it.each<[what: string, before: string, after: string]>([
    ["8 players: everything stays", `${SEVEN}, outside sub`, `${SEVEN}, outside sub`],
    ["7 players: nobody is a sub", "setter, outside, outside sub, middle, middle, opposite, libero", "setter, outside, -, middle, middle, opposite, libero"],
    ["7 players: also more than one", "setter, outside sub, opposite sub, middle, middle sub, -, libero sub", "setter, -, -, middle, -, -, -"],
    ["6 players: no Libero", "setter, outside, outside, middle, opposite, libero", "setter, outside, outside, middle, opposite, -"],
    ["5 players: no Libero or Opposite", "setter, outside, middle, opposite, libero", "setter, outside, middle, -, -"],
    ["4 players: as with 5", "setter, outside, opposite, outside sub", "setter, outside, -, -"],
  ])("%s", async (_, before, after) => {
    const coming = players(before);
    const kept = (await form()).dropMissingPlaces(coming);
    expect(kept.map(({ place }) => shown(place)).join(", ")).toBe(after);
    expect(kept.map(({ name }) => name), "everyone is still there, in the same order").toEqual(coming.map(({ name }) => name));
    expect(coming, "what it was given stays the same").toEqual(players(before));
  });
});
