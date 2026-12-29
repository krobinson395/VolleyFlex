/**
 * Checks the tests' own solvers, so a mistake in them can't pass as an engine
 * bug. Nothing here uses the engine.
 */
import { describe, expect, it } from "vitest";
import type { Player } from "@/matching/types";
import {
  ruleCases,
  seasonGroup,
  setterHopefuls,
  workedExamples,
} from "./cases";
import { solveByCounting } from "./counting-solver";
import { solveExhaustively } from "./exhaustive-solver";
import {
  describeGroup,
  details,
  lineupKey,
  player,
  Random,
  randomGroup,
} from "./helpers";
import {
  effectiveChoices,
  gotFirstChoice,
  lineupProblems,
  priorityOf,
  valueOf,
} from "./spec-rules";

describe("the comparison solvers match hand-worked results", () => {
  it.each([...workedExamples, ...ruleCases])("$name", ({ players, best }) => {
    const exhaustive = solveExhaustively(players);
    expect(exhaustive.best.map(lineupKey).sort()).toEqual(
      best.map(lineupKey).sort(),
    );

    const counting = solveByCounting(players);
    expect(counting.value).toEqual(exhaustive.value);
    expect(counting.ways).toBe(best.length);
    for (const lineup of best) {
      expect(lineupProblems(players, lineup)).toEqual([]);
      expect(valueOf(players, lineup)).toEqual(exhaustive.value);
    }
  });

  it("gives the values worked out by hand for Examples 1, 2 and 4", () => {
    const [one, two, , four] = workedExamples;
    // Six first choices at priority 1.
    expect(solveByCounting(one.players).value).toEqual([0, 0, -6, 0, 0]);
    // Ben at 3, and four others at 1.
    expect(solveByCounting(two.players).value).toEqual([0, 0, -7, 0, 0]);
    // Eight first choices, less 4 for a sub who didn't volunteer. One sub over
    // two Outside places is 1/2, doubled to 1.
    expect(solveByCounting(four.players).value).toEqual([0, 0, -4, 0, 1]);
  });

  it("Example 5: each Setter hopeful plays it 2 to 4 times, however ties fall", () => {
    // Follows every possible tie through all 9 games.
    let states = new Map([
      ["start", { miss: seasonGroup.map(() => 0), setter: [0, 0, 0] }],
    ]);
    for (let game = 0; game < 9; game++) {
      const next: typeof states = new Map();
      for (const { miss, setter } of states.values()) {
        const players = seasonGroup.map((p, i) => ({ ...p, missPoints: miss[i] }));
        for (const lineup of solveExhaustively(players).best) {
          const position = new Map(lineup.map((p) => [p.playerId, p.position]));
          const newMiss = players.map((p) => {
            const got = position.get(p.id);
            if (got === p.first) return 0;
            return p.missPoints + (got === p.second ? 1 : 3);
          });
          const newSetter = setter.map(
            (count, i) =>
              count + (position.get(setterHopefuls[i]) === "setter" ? 1 : 0),
          );
          next.set(JSON.stringify([newMiss, newSetter]), {
            miss: newMiss,
            setter: newSetter,
          });
        }
      }
      states = next;
    }
    const counts = [...states.values()].flatMap((s) => s.setter);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...counts)).toBeLessThanOrEqual(4);
  });
});

describe("the rules the solvers share", () => {
  it.each<[number, Player["first"], Player["second"], unknown]>([
    // Attending, first, second, what they count as.
    [7, "libero", "opposite", { first: "libero", second: "opposite" }],
    [7, "outside", "fill", { first: "outside", second: "fill" }],
    [7, "fill", null, { first: null, second: null }],
    [6, "setter", "libero", { first: "setter", second: "fill" }],
    [6, "libero", "setter", { first: "setter", second: "fill" }],
    [6, "libero", "fill", { first: null, second: null }],
    [6, "opposite", "libero", { first: "opposite", second: "fill" }],
    [5, "opposite", "libero", { first: null, second: null }],
    [5, "libero", "opposite", { first: null, second: null }],
    [5, "opposite", "middle", { first: "middle", second: "fill" }],
    [5, "outside", "opposite", { first: "outside", second: "fill" }],
  ])("M-5: %i players, %s then %s", (attending, first, second, expected) => {
    expect(effectiveChoices(player("A", first, second), attending)).toEqual(
      expected,
    );
  });

  it("M-6: the bonus of 4 needs a volunteer and more than 7 players", () => {
    const volunteer = player("A", "setter", "fill", { willing: true, miss: 2 });
    const other = { ...volunteer, willingToSub: false };
    expect(priorityOf(volunteer, 7)).toBe(3);
    expect(priorityOf(volunteer, 8)).toBe(7);
    expect(priorityOf(other, 8)).toBe(3);
  });
});

describe("the two solvers agree with each other", () => {
  it.each([5, 6, 7, 8, 9])("on random groups of %i", (size) => {
    const random = new Random(1000 + size);
    const groups = size === 9 ? 10 : 80;
    for (let i = 0; i < groups; i++) {
      const players = randomGroup(random, size);
      const exhaustive = solveExhaustively(players);
      const counting = solveByCounting(players);
      const message = describeGroup(players);
      expect(counting.value, message).toEqual(exhaustive.value);
      expect(counting.ways, message).toBe(exhaustive.best.length);
      expect(lineupProblems(players, exhaustive.best[0]), message).toEqual([]);
      expect(valueOf(players, exhaustive.best[0]), message).toEqual(
        exhaustive.value,
      );
    }
  }, 60_000);
});

describe("the rules themselves never punish priority", () => {
  // If these fail, the document contradicts itself and the engine isn't at fault.
  it("extra miss points or volunteering keep a first choice within reach", () => {
    const random = new Random(77);
    for (let i = 0; i < 25; i++) {
      const players = randomGroup(random, 8);
      const before = solveExhaustively(players).best;
      const index = random.below(8);
      const chosen = players[index];
      const got = (lineups: typeof before) =>
        lineups.map((lineup) => gotFirstChoice(chosen, 8, lineup));
      if (!got(before).includes(true)) continue;

      const withPlayer = (change: Partial<Player>) =>
        solveExhaustively(
          players.map((p, j) => (j === index ? { ...p, ...change } : p)),
        ).best;
      const message = details(`group ${i}, player ${chosen.id}`, players);
      const missed = got(withPlayer({ missPoints: chosen.missPoints + 1 }));
      expect(missed, message).not.toContain(false);
      const volunteered = got(withPlayer({ willingToSub: true }));
      expect(volunteered, message).toContain(true);
      if (!got(before).includes(false)) {
        expect(volunteered, message).not.toContain(false);
      }
    }
  }, 60_000);
});
