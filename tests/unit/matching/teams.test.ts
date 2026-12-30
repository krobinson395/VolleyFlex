/** Pickup teams: M-11 to M-14, PICK-4 and PICK-5. */
import { describe, expect, it } from "vitest";
import { matchLineup, type Choice, type Player, type Position } from "@/matching";
import {
  hasOtherResult,
  isSameResult,
  matchTeams,
  teamCounts,
  teamSizes,
} from "@/matching/teams";
import { baseGroup, ruleCases, workedExamples } from "./cases";
import { solveByCounting } from "./counting-solver";
import { LONG, SIZES } from "./engine-checks";
import { solveExhaustively } from "./exhaustive-solver";
import { details, lineupKey, player, Random, randomGroup } from "./helpers";
import { countPlaces, valueOf } from "./spec-rules";
import {
  canBeImproved,
  splitSizes,
  teamProblems,
  type TeamPlacement,
} from "./team-rules";

/** A pickup group: nobody has a history (M-12). */
const withoutHistory = (players: readonly Player[]): Player[] =>
  players.map((p) => ({ ...p, missPoints: 0, subAppearances: 0 }));
const pickupGroup = (random: Random, size: number) =>
  withoutHistory(randomGroup(random, size));

/** Checks everything but the choice of lineup, and gives the result back. */
function dealt(players: readonly Player[], teamCount: number, seed: string): TeamPlacement[] {
  const result = matchTeams(players, teamCount, seed);
  expect(
    teamProblems(players, teamCount, result),
    details(`${seed}, ${teamCount} teams`, players, result),
  ).toEqual([]);
  return result;
}

/** Who plays together and where, whatever the teams are numbered. */
const resultKey = (result: readonly TeamPlacement[]) =>
  [...new Set(result.map(({ team }) => team))]
    .map((team) => lineupKey(result.filter((p) => p.team === team)))
    .sort()
    .join(" | ");

const possibleCounts = (size: number) =>
  Array.from({ length: 8 }, (_, i) => i + 1).filter((count) => {
    const sizes = splitSizes(size, count);
    return sizes[0] <= 14 && sizes[count - 1] >= 5;
  });

describe("M-11, M-14, PICK-4: how many teams, and how big", () => {
  it.each([0, 1, 2, 3, 4])("PICK-6: %i players are too few for a team", (size) => {
    expect(teamCounts(size)).toBeNull();
  });

  it.each([
    // Players from, to, fewest teams, most teams, suggested.
    [5, 9, 1, 1, 1],
    [10, 14, 1, 2, 2],
    [15, 17, 2, 3, 2],
    [18, 19, 2, 3, 3],
    [20, 23, 2, 4, 3],
    [24, 24, 2, 4, 4],
    [25, 28, 2, 5, 4],
    [29, 29, 3, 5, 4],
    [30, 34, 3, 6, 5],
    [35, 35, 3, 7, 5],
    [36, 39, 3, 7, 6],
    [40, 41, 3, 8, 6],
    [42, 42, 3, 8, 7],
  ])("M-11, M-14: %i to %i players make %i to %i teams, and %i is suggested", (from, to, min, max, suggested) => {
    for (let size = from; size <= to; size++) {
      expect(teamCounts(size), `${size} players`).toEqual({ min, max, suggested });
    }
  });

  it("M-11: sizes are as equal as possible and largest first, for every number of players", () => {
    expect(teamSizes(7, 1)).toEqual([7]);
    expect(teamSizes(13, 2)).toEqual([7, 6]);
    expect(teamSizes(20, 3)).toEqual([7, 7, 6]);
    expect(teamSizes(42, 8)).toEqual([6, 6, 5, 5, 5, 5, 5, 5]);
    for (let size = 5; size <= 42; size++) {
      for (const count of possibleCounts(size)) {
        expect(teamSizes(size, count), `${size} in ${count}`).toEqual(splitSizes(size, count));
      }
    }
  });
});

describe("PICK-4, M-12: one team", () => {
  it.each(SIZES)("PICK-4: %i players get the same places as matchLineup", (size) => {
    const random = new Random(20_000 + size);
    for (let i = 0; i < 25; i++) {
      const players = pickupGroup(random, size);
      const seed = `one-${size}-${i}`;
      expect(dealt(players, 1, seed), details(seed, players)).toEqual(
        matchLineup(players, seed).map((placement) => ({ ...placement, team: 1 })),
      );
    }
  }, LONG);

  it("M-12, PICK-5: miss points and past sub appearances count for nothing", () => {
    const random = new Random(21_000);
    for (let i = 0; i < 60; i++) {
      const size = 5 + (i % 12);
      const players = randomGroup(random, size);
      for (const count of possibleCounts(size)) {
        expect(matchTeams(players, count, `history-${i}`)).toEqual(
          matchTeams(withoutHistory(players), count, `history-${i}`),
        );
        expect(hasOtherResult(players, count)).toBe(
          hasOtherResult(withoutHistory(players), count),
        );
      }
    }
  }, LONG);
});

describe("M-1, M-2, M-11, M-13: complete teams with even sizes and subs", () => {
  // The check for a better result covers steps 1 to 5 of M-7 for every size.
  it("M-7, M-12: random groups of 10 to 42 get the best result in every possible number of teams", () => {
    const random = new Random(22_000);
    for (let size = 10; size <= 42; size++) {
      for (const count of possibleCounts(size)) {
        for (let i = 0; i < 3; i++) {
          const players = pickupGroup(random, size);
          const seed = `every-${size}-${count}-${i}`;
          const result = dealt(players, count, seed);
          expect(
            canBeImproved(players, splitSizes(size, count), result),
            details(`${seed} could be better`, players, result),
          ).toBe(false);
        }
      }
    }
  }, LONG);

  it.each([10, 11, 12, 13, 14, 15, 16])("M-7, M-12: matches a second exact method for %i players in two teams", (size) => {
    const random = new Random(23_000 + size);
    const sizes = splitSizes(size, 2);
    for (let i = 0; i < 12; i++) {
      const players = pickupGroup(random, size);
      const seed = `two-${size}-${i}`;
      const result = dealt(players, 2, seed);
      expect(
        valueOf(players, result, sizes[0]),
        details(seed, players, result),
      ).toEqual(solveByCounting(players, sizes).value);
    }
  }, LONG);

  it.each<[Position, number, number, number]>([
    // Position everyone wants, players, teams, players who can have it.
    ["outside", 16, 2, 6], // 4 starters and all 2 subs.
    ["outside", 20, 2, 10], // 3 subs in each team, exactly at the limit.
    ["outside", 22, 2, 10], // Would be 12 without the limit.
    ["middle", 22, 2, 10],
    ["outside", 42, 3, 15],
    ["opposite", 17, 2, 4],
    ["libero", 28, 2, 4],
    ["setter", 25, 3, 3], // Setter never has a sub.
  ])("M-2, M-12: everyone wants %s: %i players, %i teams, %i can play it", (position, size, count, most) => {
    const players = Array.from({ length: size }, (_, i) =>
      player(`p${i + 1}`, position, "fill", { willing: i % 2 === 0 }),
    );
    const result = dealt(players, count, "crowd");
    const { starters, subs } = countPlaces(result);
    expect(starters[position] + subs[position]).toBe(most);
    expect(canBeImproved(players, splitSizes(size, count), result)).toBe(false);
  });

  it("M-2, M-13: crowded groups stay within every limit and keep their subs apart", () => {
    const random = new Random(24_000);
    for (let i = 0; i < 80; i++) {
      const size = 16 + random.below(27);
      const count = random.pick(possibleCounts(size).slice(0, 2));
      const popular = [random.pick(["outside", "middle"] as const), "opposite", "libero"] as const;
      const players = pickupGroup(random, size).map((p) => {
        if (random.chance(0.2)) return p;
        const [first, second] = random.shuffle(popular);
        return { ...p, first, second };
      });
      const result = dealt(players, count, `limits-${i}`);
      expect(
        canBeImproved(players, splitSizes(size, count), result),
        details(`limits-${i} could be better`, players, result),
      ).toBe(false);
    }
  }, LONG);

  it("PICK-6: 42 players in any number of teams takes well under a second", () => {
    const random = new Random(25_000);
    const groups = [
      pickupGroup(random, 42),
      Array.from({ length: 42 }, (_, i) => player(`p${i + 1}`, "fill", null)),
      Array.from({ length: 42 }, (_, i) => player(`p${i + 1}`, "outside", "middle")),
    ];
    for (const players of groups) {
      for (const count of [3, 4, 5, 6, 7, 8]) {
        const start = performance.now();
        dealt(players, count, "full");
        expect(performance.now() - start, `${count} teams`).toBeLessThan(1000);
      }
    }
  });
});

describe("M-5: a position that only some teams have", () => {
  const fills = (count: number) =>
    Array.from({ length: count }, (_, i) => player(`Fill${i + 1}`, "fill", null));
  const place = (result: readonly TeamPlacement[], id: string) => {
    const { position, team } = result.find((p) => p.playerId === id)!;
    return { position, teamSize: result.filter((p) => p.team === team).length };
  };

  it("M-5: with teams of 7 and 6, a Libero choice stands, and is on the team of 7", () => {
    // If Lou's Libero choice were replaced, Lou would compete for Setter.
    const players = [
      player("Lou", "libero", "setter"),
      player("Sam", "setter", "libero"),
      player("Syd", "setter", "libero"),
      ...fills(10),
    ];
    for (let i = 0; i < 20; i++) {
      const result = dealt(players, 2, `libero-${i}`);
      expect(place(result, "Lou")).toEqual({ position: "libero", teamSize: 7 });
      expect(place(result, "Sam").position).toBe("setter");
      expect(place(result, "Syd").position).toBe("setter");
    }
  });

  it("M-5: with teams of 6 and 5, an Opposite choice stands, and a Libero choice is replaced", () => {
    const players = [
      player("Oli", "opposite", "setter"),
      player("Sam", "setter", "opposite"),
      // Lou's second choice moves up, so Lou gets Setter too.
      player("Lou", "libero", "setter"),
      // Nobody wants Middle second, so Mia must get it.
      player("Mia", "libero", "middle"),
      ...fills(7),
    ];
    for (let i = 0; i < 20; i++) {
      const result = dealt(players, 2, `opposite-${i}`);
      expect(place(result, "Oli")).toEqual({ position: "opposite", teamSize: 6 });
      expect(place(result, "Sam").position).toBe("setter");
      expect(place(result, "Lou").position).toBe("setter");
      expect(place(result, "Mia").position).toBe("middle");
    }
  });

  it.each([
    [10, 2],
    [11, 2],
    [12, 2],
    [13, 2],
    [16, 3],
  ])("M-5, M-12: %i players in %i teams who all chose Opposite or Libero", (size, count) => {
    const random = new Random(26_000 + size);
    const sizes = splitSizes(size, count);
    for (let i = 0; i < 20; i++) {
      const players = pickupGroup(random, size).map((p) => {
        const missing: Choice[] = random.shuffle(["opposite", "libero"]);
        const other = random.pick<Choice>(["setter", "outside", "middle", "fill"]);
        const [first, second] = random.pick([
          [missing[0], missing[1]],
          [missing[0], other],
          [other === "fill" ? "setter" : other, missing[0]],
        ]);
        return { ...p, first, second };
      });
      const result = dealt(players, count, `some-${size}-${i}`);
      expect(
        valueOf(players, result, sizes[0]),
        details(`some-${size}-${i}`, players, result),
      ).toEqual(solveByCounting(players, sizes).value);
    }
  }, LONG);
});

describe("M-13: seeds and dealing", () => {
  it("M-8, M-13: the same seed gives the same teams, whatever order the players are in", () => {
    const random = new Random(27_000);
    for (let size = 5; size <= 42; size += 1) {
      const players =
        size % 2 === 0
          ? pickupGroup(random, size)
          : Array.from({ length: size }, (_, i) => player(`p${i + 1}`, "outside", "middle"));
      for (const count of possibleCounts(size)) {
        const seed = `same-${size}-${count}`;
        const first = matchTeams(players, count, seed);
        matchTeams(pickupGroup(random, 12), 2, "another group in between");
        expect(matchTeams(players, count, seed)).toEqual(first);
        const byId = new Map(first.map((p) => [p.playerId, p]));
        const shuffled = random.shuffle(players);
        expect(matchTeams(shuffled, count, seed), details(seed, shuffled)).toEqual(
          shuffled.map(({ id }) => byId.get(id)),
        );
      }
    }
  }, LONG);

  it("M-13: does not change its input", () => {
    const players = pickupGroup(new Random(27_500), 17);
    const copy = structuredClone(players);
    players.forEach((p) => Object.freeze(p));
    matchTeams(Object.freeze(players), 2, "game");
    hasOtherResult(players, 2);
    expect(players).toEqual(copy);
  });

  /** Two full teams where every player's position is certain. */
  const certain = (): Player[] =>
    ["a", "b"].flatMap((half) =>
      (["setter", "outside", "outside", "middle", "middle", "opposite", "libero"] as const).map(
        (position, i) => player(`${position}-${half}${i}`, position, "fill"),
      ),
    );
  const GAMES = 400;

  it("M-13: different seeds deal the same places to different teams, without favor", () => {
    const players = certain();
    const inTeam1 = new Map<string, number>();
    const together = new Map<string, number>();
    const seen = new Set<string>();
    for (let i = 0; i < GAMES; i++) {
      const result = dealt(players, 2, `deal-${i}`);
      seen.add(resultKey(result));
      for (const a of result) {
        expect(a.position).toBe(a.playerId.split("-")[0]);
        if (a.team === 1) inTeam1.set(a.playerId, (inTeam1.get(a.playerId) ?? 0) + 1);
        for (const b of result) {
          if (a.playerId >= b.playerId || a.team !== b.team) continue;
          const pair = `${a.playerId} ${b.playerId}`;
          together.set(pair, (together.get(pair) ?? 0) + 1);
        }
      }
    }
    // There are 144 ways to split them, and 400 games should show most of them.
    expect(seen.size).toBeGreaterThan(110);

    // Chance alone stays well inside these bounds, which are 6 standard
    // deviations either side.
    const near = (share: number) => {
      const spread = 6 * Math.sqrt(GAMES * share * (1 - share));
      return [GAMES * share - spread, GAMES * share + spread];
    };
    const expectNear = (count: number, share: number, what: string) => {
      const [low, high] = near(share);
      expect(count, what).toBeGreaterThan(low);
      expect(count, what).toBeLessThan(high);
    };
    for (const { id } of players) expectNear(inTeam1.get(id) ?? 0, 1 / 2, `${id} in team 1`);
    for (const a of players) {
      for (const b of players) {
        if (a.id >= b.id) continue;
        // Of the three others at Outside or Middle, one is a teammate. Players
        // alone at their position never play together.
        const pairs = a.first === "outside" || a.first === "middle" ? 1 / 3 : 0;
        const share = a.first === b.first ? pairs : 1 / 2;
        const count = together.get(`${a.id} ${b.id}`) ?? 0;
        if (share === 0) expect(count).toBe(0);
        else expectNear(count, share, `${a.id} with ${b.id}`);
      }
    }
  }, LONG);

  it("M-13: with uneven teams, the same people aren't always on the bigger one", () => {
    const players = certain().slice(0, -1); // One Libero, so teams of 7 and 6.
    const inBigger = new Map<string, number>();
    for (let i = 0; i < 200; i++) {
      const result = dealt(players, 2, `uneven-${i}`);
      const { team } = result.find(({ position }) => position === "libero")!;
      for (const p of result) {
        if (p.team === team) inBigger.set(p.playerId, (inBigger.get(p.playerId) ?? 0) + 1);
      }
    }
    for (const { id, first } of players) {
      if (first === "libero") continue;
      expect(inBigger.get(id) ?? 0, id).toBeGreaterThan(55);
      expect(inBigger.get(id) ?? 0, id).toBeLessThan(145);
    }
  }, LONG);

  it("M-7 step 6, M-13: ties are drawn at random too, without favor", () => {
    const players = Array.from({ length: 16 }, (_, i) => player(`p${i + 1}`, "fill", null));
    const setter = new Map(players.map(({ id }) => [id, 0]));
    const sub = new Map(setter);
    for (let i = 0; i < GAMES; i++) {
      for (const { playerId, position, isSub } of dealt(players, 2, `tie-${i}`)) {
        if (position === "setter") setter.set(playerId, setter.get(playerId)! + 1);
        if (isSub) sub.set(playerId, sub.get(playerId)! + 1);
      }
    }
    // An even split is 50 each. The bounds are loose on purpose.
    for (const [id, count] of [...setter, ...sub]) {
      expect(count, id).toBeGreaterThan(15);
      expect(count, id).toBeLessThan(95);
    }
  }, LONG);
});

describe("PICK-4: hasOtherResult", () => {
  it.each([...workedExamples, ...ruleCases].filter(({ players }) =>
    players.every((p) => p.missPoints === 0 && p.subAppearances === 0),
  ))("PICK-4: $name", ({ players, best }) => {
    expect(hasOtherResult(players, 1)).toBe(best.length > 1);
  });

  it.each([5, 6, 7, 8])("PICK-4: agrees with listing every lineup for groups of %i", (size) => {
    const random = new Random(28_000 + size);
    const answers = { yes: 0, no: 0 };
    for (let i = 0; i < 80; i++) {
      const players = pickupGroup(random, size);
      const { best } = solveExhaustively(players);
      expect(hasOtherResult(players, 1), details(`${best.length} best`, players)).toBe(
        best.length > 1,
      );
      answers[best.length > 1 ? "yes" : "no"]++;
    }
    expect(answers.yes).toBeGreaterThan(5);
    expect(answers.no).toBeGreaterThan(size === 8 ? 0 : 5);
  }, LONG);

  it("PICK-4: agrees with counting the best lineups for groups of 9 to 14", () => {
    const random = new Random(29_000);
    const answers = { yes: 0, no: 0 };
    for (let i = 0; i < 120; i++) {
      const size = 9 + (i % 6);
      // Mostly players who get what they want, so that some groups have no tie.
      const wanted: Position[] = random.shuffle([
        "setter", "outside", "outside", "middle", "middle", "opposite", "libero",
        "opposite", "libero", "outside", "middle", "outside", "middle", "outside",
      ] as const).slice(0, size);
      const players = pickupGroup(random, size).map((p, j) => ({
        ...p,
        first: wanted[j],
        second: "fill" as const,
        willingToSub: random.chance(0.5),
      }));
      const { ways } = solveByCounting(players);
      expect(hasOtherResult(players, 1), details(`${ways} best`, players)).toBe(ways > 1);
      answers[ways > 1 ? "yes" : "no"]++;
    }
    expect(answers.yes).toBeGreaterThan(5);
    expect(answers.no).toBeGreaterThan(5);
  }, LONG);

  it("PICK-4: two people who can trade places are another result, until one can't", () => {
    const others = baseGroup().filter(({ id }) => !["Ben", "Fay"].includes(id));
    const traders = [
      ...others,
      player("Ben", "setter", "opposite"),
      player("Fay", "setter", "opposite"),
    ];
    expect(solveExhaustively(traders).best).toHaveLength(2);
    expect(hasOtherResult(traders, 1)).toBe(true);
    const settled = [...others, player("Ben", "setter", "opposite"), player("Fay", "setter", "middle")];
    expect(solveExhaustively(settled).best).toHaveLength(1);
    expect(hasOtherResult(settled, 1)).toBe(false);
  });

  it("PICK-4: a lineup that is worse only because its subs are bunched is not another result", () => {
    // The two volunteers are the subs, and Yas gets Outside. Zed could join in
    // anywhere, but only Middle spreads the subs evenly.
    const players = [
      ...baseGroup(),
      player("Yas", "outside", "fill", { willing: true }),
      player("Zed", "fill", null, { willing: true }),
    ];
    const { best } = solveExhaustively(players);
    expect(best).toHaveLength(1);
    expect(best[0]).toContainEqual({ playerId: "Zed", position: "middle", isSub: true });
    expect(hasOtherResult(players, 1)).toBe(false);
  });

  it("PICK-4, M-13: several teams can always be dealt differently, even when every place is certain", () => {
    for (const [size, count] of [[10, 2], [11, 2], [13, 2], [14, 2], [15, 3], [21, 3], [42, 8]]) {
      const spots = splitSizes(size, count).flatMap((teamSize) =>
        (["setter", "outside", "outside", "middle", "middle", "opposite", "libero"] as const).slice(0, teamSize),
      );
      const players = spots.map((position, i) => player(`p${i + 1}`, position, "fill"));
      expect(hasOtherResult(players, count), `${size} in ${count}`).toBe(true);
      const keys = new Set(
        Array.from({ length: 12 }, (_, i) => resultKey(dealt(players, count, `again-${i}`))),
      );
      expect(keys.size, `${size} in ${count}`).toBeGreaterThan(1);
    }
  });

  it("PICK-4: it is true exactly when other seeds change the lineup", () => {
    const random = new Random(30_000);
    for (let i = 0; i < 40; i++) {
      const players = pickupGroup(random, 5 + (i % 10));
      const keys = new Set(
        Array.from({ length: 40 }, (_, j) => resultKey(matchTeams(players, 1, `seed-${j}`))),
      );
      expect(hasOtherResult(players, 1), details(`${keys.size} seen`, players)).toBe(keys.size > 1);
    }
  }, LONG);
});

describe("PICK-4: isSameResult", () => {
  const players = pickupGroup(new Random(5150), 16);
  const result = matchTeams(players, 2, "one");
  const swapTeams = (p: TeamPlacement) => ({ ...p, team: 3 - p.team });

  it("PICK-4: ignores team numbers and the order of the list", () => {
    expect(isSameResult(result, [...result])).toBe(true);
    expect(isSameResult(result, result.map(swapTeams))).toBe(true);
    expect(isSameResult(result, [...result].reverse())).toBe(true);
  });

  it("PICK-4: notices a trade between teams, a different place and a missing player", () => {
    const setters = result.filter(({ position }) => position === "setter");
    const traded = result.map((p) => (setters.includes(p) ? swapTeams(p) : p));
    expect(isSameResult(result, traded)).toBe(false);

    const [setter] = setters;
    const middle = result.find((p) => p.position === "middle" && !p.isSub)!;
    const moved = result.map((p) => {
      if (p === setter) return { ...p, position: middle.position };
      return p === middle ? { ...p, position: setter.position } : p;
    });
    expect(isSameResult(result, moved)).toBe(false);

    const sub = result.find((p) => p.isSub)!;
    const started = result.map((p) => (p === sub ? { ...p, isSub: false } : p));
    expect(isSameResult(result, started)).toBe(false);
    expect(isSameResult(result, result.slice(1))).toBe(false);
  });

  it("PICK-4: agrees with comparing who plays together and where", () => {
    const small = pickupGroup(new Random(99), 10);
    const results = Array.from({ length: 40 }, (_, i) => matchTeams(small, 2, `${i}`));
    for (const a of results) {
      for (const b of results) {
        expect(isSameResult(a, b)).toBe(resultKey(a) === resultKey(b));
      }
    }
  });
});

describe("matchTeams input", () => {
  const group = (size: number) =>
    Array.from({ length: size }, (_, i) => player(`p${i + 1}`, "outside", "middle"));

  // A result would break M-11, so there can't be one.
  it.each([
    [4, 1],
    [9, 2],
    [15, 1],
    [29, 2],
    [42, 9],
    [10, 0],
    [10, -1],
    [10, 1.5],
    [10, NaN],
  ])("M-11: refuses %i players in %d teams", (size, count) => {
    expect(() => matchTeams(group(size), count, "game")).toThrow(Error);
  });

  it("M-1: refuses two players with the same ID", () => {
    expect(() => matchTeams([...group(10), player("p1", "setter", "fill")], 2, "game")).toThrow(Error);
  });
});
