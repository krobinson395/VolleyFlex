/** Compares the engine with the solvers, and checks what priority does. */
import { describe, expect, it } from "vitest";
import { matchLineup, type Player } from "@/matching";
import { solveByCounting } from "./counting-solver";
import { expectBest, LONG, SIZES } from "./engine-checks";
import { solveExhaustively } from "./exhaustive-solver";
import {
  details,
  lineupKey,
  player,
  Random,
  randomChoices,
  randomGroup,
} from "./helpers";
import { gotFirstChoice } from "./spec-rules";

function replace(
  players: readonly Player[],
  index: number,
  change: Partial<Player>,
): Player[] {
  return players.map((p, i) => (i === index ? { ...p, ...change } : p));
}

describe("M-7, M-9: the result is the true best lineup", () => {
  it.each([5, 6, 7, 8])("M-9: matches an exhaustive search for %i players", (size) => {
    const random = new Random(3000 + size);
    for (let i = 0; i < 100; i++) {
      const players = randomGroup(random, size);
      const { value, best } = solveExhaustively(players);
      const lineup = expectBest(players, `exhaustive-${size}-${i}`, value);
      expect(best.map(lineupKey)).toContain(lineupKey(lineup));
    }
  }, LONG);

  it.each([9, 10, 11, 12, 13, 14])("M-9: matches the second exact method for %i players", (size) => {
    const random = new Random(4000 + size);
    for (let i = 0; i < 40; i++) {
      const players = randomGroup(random, size);
      expectBest(players, `counting-${size}-${i}`, solveByCounting(players).value);
    }
  }, LONG);

  it.each(SIZES)("M-9: stays exact when one of %i players has 1,000,000 miss points", (size) => {
    const random = new Random(5000 + size);
    for (let i = 0; i < 20; i++) {
      const players = replace(
        randomGroup(random, size).map((p) => ({
          ...p,
          missPoints: p.missPoints % 10,
        })),
        random.below(size),
        { missPoints: 1_000_000 },
      );
      expectBest(players, `large-${size}-${i}`, solveByCounting(players).value);
    }
  }, LONG);
});

describe("M-6: priority never works against a player", () => {
  it("M-6: extra miss points never cost a player their first choice", () => {
    const random = new Random(6000);
    let compared = 0;
    for (let i = 0; i < 60; i++) {
      const size = SIZES[i % SIZES.length];
      const players = randomGroup(random, size);
      const before = matchLineup(players, `miss-${i}`);
      players.forEach((p, index) => {
        if (!gotFirstChoice(p, size, before)) return;
        const extra = random.pick([1, 2, 5, 1_000_000]);
        const changed = replace(players, index, {
          missPoints: p.missPoints + extra,
        });
        // Extra priority breaks any tie in the player's favor, so this holds
        // for every seed, not only the same one.
        for (const seed of [`miss-${i}`, `miss-${i}-other`]) {
          const after = matchLineup(changed, seed);
          expect(
            gotFirstChoice(changed[index], size, after),
            details(`${seed}: ${p.id} lost their first choice with ${extra} more miss points`, players, after),
          ).toBe(true);
        }
        compared++;
      });
    }
    expect(compared).toBeGreaterThan(100);
  }, LONG);

  // Same game, same seed. A volunteer and a non-volunteer can be tied for a
  // place both before and after volunteering, so the random pick in step 6 must
  // not change just because someone volunteered.
  it("M-6: volunteering to sub never costs a player their first choice in the same game", () => {
    const random = new Random(7000);
    let compared = 0;
    for (let i = 0; i < 150; i++) {
      const size = 8 + (i % 7);
      const players = randomGroup(random, size);
      const before = matchLineup(players, `volunteer-${i}`);
      players.forEach((p, index) => {
        if (p.willingToSub || !gotFirstChoice(p, size, before)) return;
        const changed = replace(players, index, { willingToSub: true });
        const after = matchLineup(changed, `volunteer-${i}`);
        expect(
          gotFirstChoice(changed[index], size, after),
          details(`volunteer-${i}: ${p.id} lost their first choice by volunteering`, players, after),
        ).toBe(true);
        compared++;
      });
    }
    expect(compared).toBeGreaterThan(100);
  }, LONG);

  it("M-6: over 2,000 random games of 8, volunteers get their first choice at least 10 points more often", () => {
    const random = new Random(8000);
    const volunteers = { players: 0, first: 0 };
    const others = { players: 0, first: 0 };
    for (let i = 0; i < 2000; i++) {
      const players: Player[] = Array.from({ length: 8 }, (_, j) => {
        const { first, second } = randomChoices(random);
        return player(`p${j + 1}`, first, second, {
          willing: random.chance(0.3),
        });
      });
      const lineup = matchLineup(players, `rate-${i}`);
      for (const p of players) {
        const group = p.willingToSub ? volunteers : others;
        group.players++;
        if (gotFirstChoice(p, 8, lineup)) group.first++;
      }
    }
    const lead =
      volunteers.first / volunteers.players - others.first / others.players;
    expect(lead).toBeGreaterThanOrEqual(0.1);
  }, LONG);
});
