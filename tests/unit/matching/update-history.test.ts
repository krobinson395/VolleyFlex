import { describe, expect, it } from "vitest";
import {
  matchLineup,
  POSITIONS,
  updateHistory,
  type Choice,
  type History,
  type Placement,
  type Player,
  type Position,
} from "@/matching";
import { player, Random, randomGroup } from "./helpers";
import { effectiveChoices, lineupProblems, startingPlaces } from "./spec-rules";

/** Everyone else in the group, so that `size` players attend in total. */
function others(size: number): Player[] {
  return Array.from({ length: size - 1 }, (_, i) =>
    player(`other${i + 1}`, "fill", null, { miss: 2, subs: 1 }),
  );
}

/** A valid lineup with the first player where asked and the rest in any order. */
function lineupWith(players: Player[], placement: Placement): Placement[] {
  const places = startingPlaces(players.length);
  const open = POSITIONS.flatMap((position) =>
    Array.from({ length: places[position] }, () => ({ position, isSub: false })),
  );
  if (players.length === 8) {
    const position = placement.isSub ? placement.position : "outside";
    open.push({ position, isSub: true });
  }
  open.splice(
    open.findIndex(
      (o) =>
        o.position === placement.position && o.isSub === placement.isSub,
    ),
    1,
  );
  return [
    placement,
    ...players.slice(1).map((p, i) => ({ playerId: p.id, ...open[i] })),
  ];
}

/** The result for one player with 4 miss points and 2 past sub appearances. */
function after(
  size: number,
  first: Choice,
  second: Choice | null,
  position: Position,
  isSub = false,
): History | undefined {
  const players = [
    player("Kim", first, second, { miss: 4, subs: 2, willing: true }),
    ...others(size),
  ];
  const lineup = lineupWith(players, { playerId: "Kim", position, isSub });
  expect(lineupProblems(players, lineup)).toEqual([]);
  return updateHistory(players, lineup).find((h) => h.playerId === "Kim");
}

describe('updateHistory: the "How a result counts" table', () => {
  it.each<[string, number, Choice, Choice | null, Position, number]>([
    // Result, attending, first, second, position played, miss points after 4.
    ["first choice resets to 0", 7, "outside", "middle", "outside", 0],
    ["second choice adds 1", 7, "outside", "middle", "middle", 5],
    ["first choice with Fill second resets to 0", 7, "outside", "fill", "outside", 0],
    ["Fill second, and anything else, adds 1", 7, "outside", "fill", "libero", 5],
    ["neither choice adds 3", 7, "outside", "middle", "setter", 7],
    ["Fill alone changes nothing", 7, "fill", null, "setter", 4],
    // Just inside each size where a position appears.
    ["Opposite counts with 6", 6, "opposite", "middle", "opposite", 0],
    ["Libero counts with 7", 7, "libero", "middle", "libero", 0],
    ["neither choice adds 3 with 7, though it would not with 6", 7, "outside", "libero", "setter", 7],
  ])("%s (%i players, %s then %s, played %s)", (_, size, first, second, position, miss) => {
    expect(after(size, first, second, position)?.missPoints).toBe(miss);
  });

  it.each<[string, number, Choice, Choice | null, Position, number]>([
    ["second choice missing, got first", 6, "setter", "libero", "setter", 0],
    ["second choice missing, got something else", 6, "setter", "libero", "middle", 5],
    ["first choice missing, got the moved-up choice", 6, "libero", "setter", "setter", 4],
    ["first choice missing, got something else", 6, "libero", "setter", "opposite", 5],
    ["first choice missing, second was Fill", 6, "libero", "fill", "outside", 4],
    ["first choice missing with 5, got the moved-up choice", 5, "opposite", "middle", "middle", 4],
    ["first choice missing with 5, got something else", 5, "opposite", "middle", "setter", 5],
    ["both choices missing", 5, "opposite", "libero", "outside", 4],
    ["both choices missing, the other way round", 5, "libero", "opposite", "setter", 4],
  ])("M-5: %s (%i players, %s then %s, played %s)", (_, size, first, second, position, miss) => {
    expect(after(size, first, second, position)?.missPoints).toBe(miss);
  });

  it.each<[string, Choice, Choice | null, Position, number]>([
    ["first choice", "outside", "middle", "outside", 0],
    ["second choice", "outside", "middle", "middle", 5],
    ["neither choice", "outside", "middle", "opposite", 7],
    ["Fill alone", "fill", null, "libero", 4],
  ])("M-3: %s counts the same for a sub as for a starter", (_, first, second, position, miss) => {
    expect(after(8, first, second, position, false)).toEqual({
      playerId: "Kim",
      missPoints: miss,
      subAppearances: 2,
    });
    // M-4: the only difference is one more sub appearance.
    expect(after(8, first, second, position, true)).toEqual({
      playerId: "Kim",
      missPoints: miss,
      subAppearances: 3,
    });
  });
});

describe("updateHistory: whole lineups", () => {
  it("M-4: returns one result per player and counts a sub appearance only for subs", () => {
    const random = new Random(500);
    for (let i = 0; i < 100; i++) {
      const size = 5 + (i % 10);
      const players = randomGroup(random, size);
      const lineup = matchLineup(players, `history-${i}`);
      const history = updateHistory(players, lineup);
      expect(history.map((h) => h.playerId).sort()).toEqual(
        players.map((p) => p.id).sort(),
      );
      for (const p of players) {
        const place = lineup.find((l) => l.playerId === p.id)!;
        const result = history.find((h) => h.playerId === p.id)!;
        expect(result.subAppearances).toBe(
          p.subAppearances + (place.isSub ? 1 : 0),
        );
        // The specific choices left after M-5, checked against the table.
        const { first, second } = effectiveChoices(p, size);
        const movedUp = first !== p.first;
        const expected =
          first === null || (place.position === first && movedUp)
            ? p.missPoints
            : place.position === first
              ? 0
              : p.missPoints +
                (second === "fill" || place.position === second ? 1 : 3);
        expect(result.missPoints, `${p.id} in history-${i}`).toBe(expected);
      }
    }
  });

  it("M-4: gives the same results whatever order the lineup is listed in", () => {
    const random = new Random(501);
    const players = randomGroup(random, 12);
    const lineup = matchLineup(players, "order");
    const byId = (history: History[]) =>
      [...history].sort((a, b) => a.playerId.localeCompare(b.playerId));
    expect(
      byId(updateHistory(random.shuffle(players), random.shuffle(lineup))),
    ).toEqual(byId(updateHistory(players, lineup)));
  });

  it("M-4: does not change its input", () => {
    const players = randomGroup(new Random(502), 10);
    const lineup = matchLineup(players, "frozen");
    const copies = structuredClone({ players, lineup });
    players.forEach((p) => Object.freeze(p));
    lineup.forEach((p) => Object.freeze(p));
    updateHistory(Object.freeze(players), Object.freeze(lineup));
    expect({ players, lineup }).toEqual(copies);
  });
});
