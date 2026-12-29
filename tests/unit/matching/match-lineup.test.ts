import { describe, expect, it } from "vitest";
import {
  matchLineup,
  updateHistory,
  type Player,
  type Position,
} from "@/matching";
import {
  baseGroup,
  ruleCases,
  seasonGroup,
  setterHopefuls,
  workedExamples,
} from "./cases";
import { solveByCounting } from "./counting-solver";
import { solveExhaustively } from "./exhaustive-solver";
import { expectBest, expectValid, LONG, SIZES } from "./engine-checks";
import {
  details,
  lineupKey,
  player,
  Random,
  randomGroup,
} from "./helpers";
import {
  countPlaces,
  effectiveChoices,
  valueOf,
} from "./spec-rules";

describe("worked examples and hand-worked rules (M-1 to M-7, M-9)", () => {
  it.each([...workedExamples, ...ruleCases])("$name", ({ players, best }) => {
    const allowed = best.map(lineupKey);
    const seen = new Set<string>();
    const games = best.length > 1 ? 60 : 5;
    for (let i = 0; i < games; i++) {
      const lineup = matchLineup(players, `game-${i}`);
      const key = lineupKey(lineup);
      expect(allowed, details(`game-${i}`, players, lineup)).toContain(key);
      seen.add(key);
    }
    // Step 6: every tied lineup turns up for some game.
    expect([...seen].sort()).toEqual([...allowed].sort());
  });

  it("Example 5, M-4: over a season, each Setter hopeful plays it 2 to 4 times", () => {
    for (let season = 0; season < 100; season++) {
      let players = seasonGroup;
      const setterGames = new Map(setterHopefuls.map((id) => [id, 0]));
      for (let game = 0; game < 9; game++) {
        const lineup = matchLineup(players, `season-${season}-game-${game}`);
        const setter = lineup.find((p) => p.position === "setter")?.playerId ?? "";
        expect(setterHopefuls).toContain(setter);
        setterGames.set(setter, (setterGames.get(setter) ?? 0) + 1);

        const history = new Map(
          updateHistory(players, lineup).map((h) => [h.playerId, h]),
        );
        players = players.map((p) => ({
          ...p,
          missPoints: history.get(p.id)!.missPoints,
          subAppearances: history.get(p.id)!.subAppearances,
        }));
      }
      for (const [id, games] of setterGames) {
        expect(games, `season ${season}, ${id}`).toBeGreaterThanOrEqual(2);
        expect(games, `season ${season}, ${id}`).toBeLessThanOrEqual(4);
      }
    }
  }, LONG);
});

describe("M-1, M-2: valid lineups", () => {
  it.each(SIZES)("M-1, M-2: random groups of %i", (size) => {
    const random = new Random(2000 + size);
    for (let i = 0; i < 30; i++) {
      const players = randomGroup(random, size);
      const seed = `valid-${size}-${i}`;
      expectValid(players, matchLineup(players, seed), seed);
    }
  }, LONG);

  it.each(SIZES)("M-1, M-2: %i players who all chose Fill alone", (size) => {
    const players = Array.from({ length: size }, (_, i) =>
      player(`p${i + 1}`, "fill", null),
    );
    expectBest(players, "all-fill", solveByCounting(players).value);
  });
});

describe("M-2: sub limits", () => {
  /** `wanting` players who want one position, and the rest on Fill alone. */
  function crowd(position: Position, wanting: number, size: number): Player[] {
    return Array.from({ length: size }, (_, i) =>
      i < wanting
        ? player(`p${i + 1}`, position, "fill", { willing: i % 2 === 0 })
        : player(`p${i + 1}`, "fill", null),
    );
  }

  it.each<[Position, number, number, number]>([
    // Position, players wanting it, attending, players who can have it.
    ["outside", 9, 9, 4], // Only 2 subs in total, so just inside the limit.
    ["outside", 9, 10, 5], // Exactly at the limit.
    ["outside", 9, 11, 5], // Would be 6 without the limit.
    ["outside", 9, 14, 5],
    ["middle", 9, 10, 5],
    ["middle", 14, 14, 5],
    ["opposite", 8, 8, 2],
    ["opposite", 9, 14, 2],
    ["libero", 9, 14, 2],
    ["setter", 9, 14, 1],
  ])("M-2: %s wanted by %i, %i attending, %i can play it", (position, wanting, size, most) => {
    const players = crowd(position, wanting, size);
    const lineup = expectBest(
      players,
      "crowd",
      solveByCounting(players).value,
    );
    const { starters, subs } = countPlaces(lineup);
    expect(starters[position] + subs[position]).toBe(most);
  });

  it("M-2, M-9: random groups with nine players wanting one position", () => {
    const random = new Random(31);
    for (let i = 0; i < 36; i++) {
      const size = 9 + (i % 6);
      const position = random.pick(["outside", "middle", "opposite", "libero"] as const);
      const players = random.shuffle(
        randomGroup(random, size).map((p, j) =>
          j < 9
            ? {
                ...p,
                first: position,
                second: random.pick(
                  (["setter", "outside", "middle", "opposite", "libero", "fill"] as const)
                    .filter((choice) => choice !== position),
                ),
              }
            : p,
        ),
      );
      expectBest(players, `nine-${i}`, solveByCounting(players).value);
    }
  }, LONG);
});

describe("M-5: replaced choices", () => {
  it.each([5, 6])("M-5: random groups of %i who all chose a position that isn't in the lineup", (size) => {
    const random = new Random(9000 + size);
    const missing: Position[] = size === 5 ? ["opposite", "libero"] : ["libero"];
    for (let i = 0; i < 100; i++) {
      const players = randomGroup(random, size).map((p) => {
        const gone = random.pick(missing);
        if (p.first === "fill") return p;
        if (random.chance(0.5)) {
          return { ...p, first: gone, second: p.second === gone ? "fill" as const : p.second };
        }
        return { ...p, first: p.first === gone ? "setter" as const : p.first, second: gone };
      });
      expectBest(players, `replaced-${size}-${i}`, solveExhaustively(players).value);

      // Writing the replaced choices out in full must not change what is best.
      const rewritten = players.map((p) => {
        const { first, second } = effectiveChoices(p, size);
        return { ...p, first: first ?? ("fill" as const), second };
      });
      const lineup = matchLineup(rewritten, `replaced-${size}-${i}`);
      expect(
        valueOf(players, lineup),
        details(`replaced-${size}-${i}`, players, lineup),
      ).toEqual(solveExhaustively(players).value);
    }
  }, LONG);
});

describe("M-8: the same inputs always give the same lineup", () => {
  it.each(SIZES)("M-8: %i players, whatever order they are listed in", (size) => {
    const random = new Random(10_000 + size);
    for (let i = 0; i < 10; i++) {
      // Every other group is made of near-identical players, so ties are common.
      const players =
        i % 2 === 0
          ? randomGroup(random, size)
          : Array.from({ length: size }, (_, j) =>
              player(`p${j + 1}`, "outside", j % 2 === 0 ? "middle" : "fill"),
            );
      const seed = `same-${size}-${i}`;
      const first = matchLineup(players, seed);
      matchLineup(randomGroup(random, 8), "another game in between");
      expect(matchLineup(players, seed)).toEqual(first);
      for (let j = 0; j < 3; j++) {
        const shuffled = random.shuffle(players);
        expect(
          lineupKey(matchLineup(shuffled, seed)),
          details(seed, shuffled),
        ).toBe(lineupKey(first));
      }
    }
  }, LONG);
});

describe("M-7 step 6: random ties", () => {
  it("M-7 step 6: different games give different tied lineups, all among the best", () => {
    const random = new Random(11_000);
    let tiedGroups = 0;
    for (let i = 0; i < 20; i++) {
      const players = randomGroup(random, 8);
      const { best } = solveExhaustively(players);
      if (best.length < 2) continue;
      tiedGroups++;
      const allowed = new Set(best.map(lineupKey));
      const seen = new Set<string>();
      for (let j = 0; j < 20; j++) {
        const lineup = matchLineup(players, `tie-${i}-${j}`);
        const key = lineupKey(lineup);
        expect(allowed.has(key), details(`tie-${i}-${j}`, players, lineup)).toBe(true);
        seen.add(key);
      }
      expect(seen.size, details(`tie-${i}`, players)).toBeGreaterThan(1);
    }
    expect(tiedGroups).toBeGreaterThan(5);
  }, LONG);

  it("M-7 step 6: the pick does not favor a player by name or list order", () => {
    // Example 4: Ana, Ben and Cam are equally likely to be the sub.
    const { players } = workedExamples[3];
    const timesSubbed = new Map<string, number>();
    for (let i = 0; i < 300; i++) {
      const sub = matchLineup(players, `fair-${i}`).find((p) => p.isSub);
      const id = sub?.playerId ?? "nobody";
      timesSubbed.set(id, (timesSubbed.get(id) ?? 0) + 1);
    }
    expect([...timesSubbed.keys()].sort()).toEqual(["Ana", "Ben", "Cam"]);
    // An even split is 100 each. The bound is loose on purpose.
    expect(Math.min(...timesSubbed.values())).toBeGreaterThan(50);
  }, LONG);

  it("M-7 step 6: more miss points don't re-draw a tie they have no part in", () => {
    // Example 4: Ana gets Outside in all three tied lineups, so extra miss
    // points leave the same tie, and the same game must keep the same pick.
    const { players } = workedExamples[3];
    const changed = players.map((p) =>
      p.id === "Ana" ? { ...p, missPoints: p.missPoints + 1 } : p,
    );
    for (let i = 0; i < 50; i++) {
      expect(matchLineup(changed, `keep-${i}`)).toEqual(
        matchLineup(players, `keep-${i}`),
      );
    }
  });
});

describe("matchLineup input", () => {
  const group = (size: number) =>
    Array.from({ length: size }, (_, i) =>
      player(`p${i + 1}`, "outside", "middle"),
    );

  it.each([0, 1, 4, 15, 20])("M-1: refuses %i players with a RangeError", (size) => {
    expect(() => matchLineup(group(size), "game")).toThrow(RangeError);
  });

  it.each([5, 14])("M-1: accepts %i players", (size) => {
    expectValid(group(size), matchLineup(group(size), "game"), "game");
  });

  it("M-1: refuses two players with the same ID", () => {
    expect(() =>
      matchLineup([...baseGroup(), player("Ana", "setter", "fill")], "game"),
    ).toThrow(Error);
  });

  it.each<[string, Player["first"], Player["second"]]>([
    ["the same position twice", "outside", "outside"],
    ["Fill twice", "fill", "fill"],
    ["Fill with a second choice", "fill", "setter"],
    ["one position and no second choice", "setter", null],
    ["a position missing today, and no second choice", "libero", null],
  ])("M-5: refuses invalid choices: %s", (_, first, second) => {
    for (const size of [5, 8, 14]) {
      const players = [...group(size - 1), player("bad", first, second)];
      expect(() => matchLineup(players, "game")).toThrow(Error);
    }
  });

  it("M-8: does not change its input", () => {
    const random = new Random(12_000);
    for (const size of SIZES) {
      const players = randomGroup(random, size);
      const copy = structuredClone(players);
      players.forEach((p) => Object.freeze(p));
      matchLineup(Object.freeze(players), "game");
      expect(players).toEqual(copy);
    }
  });
});
