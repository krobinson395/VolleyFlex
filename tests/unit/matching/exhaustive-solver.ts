/**
 * Finds the best lineups by trying every valid one. Independent of the engine.
 * Practical up to 9 players, or 11 in two teams whose places are filled together.
 */
import { POSITIONS, type Placement, type Player } from "@/matching/types";
import {
  compareValues,
  doubledSpread,
  playerCost,
  type LineupValue,
} from "./spec-rules";
import { pooledPlaces } from "./team-rules";

export interface ExhaustiveResult {
  value: LineupValue;
  /** Every lineup that is equally good after step 5. */
  best: Placement[][];
}

/** `sizes` lists the team sizes, largest first. */
export function solveExhaustively(
  players: readonly Player[],
  sizes: readonly number[] = [players.length],
): ExhaustiveResult {
  const n = players.length;
  const { starters, subLimits, totalSubs } = pooledPlaces(sizes);
  const options = POSITIONS.flatMap((position) => [
    { position, isSub: false, limit: starters[position] },
    { position, isSub: true, limit: subLimits[position] },
  ]).filter((option) => option.limit > 0);
  const costs = players.map((player) =>
    options.map((o) => playerCost(player, sizes[0], o.position, o.isSub)),
  );

  const used = options.map(() => 0);
  const chosen: number[] = [];
  let bestValue: LineupValue | null = null;
  let bestChoices: number[][] = [];

  function visit(
    index: number,
    subsLeft: number,
    a: number,
    b: number,
    c: number,
    d: number,
  ): void {
    if (index === n) {
      // Sub places are all used, so every starting place is filled too.
      if (subsLeft !== 0) return;
      const subs = { setter: 0, outside: 0, middle: 0, opposite: 0, libero: 0 };
      options.forEach((o, i) => {
        if (o.isSub) subs[o.position] = used[i];
      });
      const value: LineupValue = [a, b, c, d, doubledSpread(subs)];
      const order = bestValue === null ? -1 : compareValues(value, bestValue);
      if (order < 0) {
        bestValue = value;
        bestChoices = [];
      }
      if (order <= 0) bestChoices.push([...chosen]);
      return;
    }
    for (let i = 0; i < options.length; i++) {
      const { isSub, limit } = options[i];
      if (used[i] === limit || (isSub && subsLeft === 0)) continue;
      const cost = costs[index][i];
      used[i]++;
      chosen.push(i);
      visit(
        index + 1,
        isSub ? subsLeft - 1 : subsLeft,
        a + cost[0],
        b + cost[1],
        c + cost[2],
        d + cost[3],
      );
      chosen.pop();
      used[i]--;
    }
  }

  visit(0, totalSubs, 0, 0, 0, 0);
  if (bestValue === null) throw new Error("No valid lineup exists");
  return {
    value: bestValue,
    best: bestChoices.map((choice) =>
      choice.map((option, player) => ({
        playerId: players[player].id,
        position: options[option].position,
        isSub: options[option].isSub,
      })),
    ),
  };
}
