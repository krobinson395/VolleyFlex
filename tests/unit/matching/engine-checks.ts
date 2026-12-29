/** Checks on the engine's result that more than one test file needs. */
import { expect } from "vitest";
import { matchLineup, type Placement, type Player } from "@/matching";
import { details } from "./helpers";
import { lineupProblems, valueOf } from "./spec-rules";

/** For tests that run many games. */
export const LONG = 60_000;
export const SIZES = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

export function expectValid(
  players: readonly Player[],
  lineup: readonly Placement[],
  label: string,
): void {
  expect(
    lineupProblems(players, lineup),
    details(label, players, lineup),
  ).toEqual([]);
}

/** Runs the engine and checks steps 1 to 5 against a known best value. */
export function expectBest(
  players: readonly Player[],
  seed: string,
  best: readonly number[],
): Placement[] {
  const lineup = matchLineup(players, seed);
  expectValid(players, lineup, seed);
  expect(valueOf(players, lineup), details(seed, players, lineup)).toEqual(best);
  return lineup;
}
