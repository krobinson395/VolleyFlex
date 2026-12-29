/**
 * Finds the best value for up to 14 players. Independent of the engine.
 *
 * Players are added one at a time. Two partial lineups that have filled the
 * same number of starting and sub places at every position can be completed in
 * exactly the same ways, so only the better one is kept. Steps 1 to 4 add up
 * player by player. Step 5 depends only on the final counts.
 */
import { POSITIONS, type Player } from "@/matching/types";
import {
  compareValues,
  doubledSpread,
  playerCost,
  startingPlaces,
  SUB_LIMITS,
  subCount,
  type LineupValue,
} from "./spec-rules";

interface PartialLineup {
  counts: number[];
  cost: [number, number, number, number];
  /** How many different lineups reach this cost. */
  ways: number;
}

export interface CountingResult {
  value: LineupValue;
  /** How many lineups are equally good after step 5. */
  ways: number;
}

export function solveByCounting(players: readonly Player[]): CountingResult {
  const n = players.length;
  const places = startingPlaces(n);
  // Slots 0 to 4 are starters and 5 to 9 are subs, in POSITIONS order.
  const limits = [
    ...POSITIONS.map((p) => places[p]),
    ...POSITIONS.map((p) => Math.min(SUB_LIMITS[p], subCount(n))),
  ];
  const weights = limits.map((_, i) => 4 ** i);

  let layer = new Map<number, PartialLineup>([
    [0, { counts: limits.map(() => 0), cost: [0, 0, 0, 0], ways: 1 }],
  ]);
  for (const player of players) {
    const costs = limits.map((_, i) =>
      playerCost(player, n, POSITIONS[i % 5], i >= 5),
    );
    const next = new Map<number, PartialLineup>();
    for (const [key, { counts, cost, ways }] of layer) {
      for (let i = 0; i < limits.length; i++) {
        if (counts[i] >= limits[i]) continue;
        const added = costs[i];
        const total: PartialLineup["cost"] = [
          cost[0] + added[0],
          cost[1] + added[1],
          cost[2] + added[2],
          cost[3] + added[3],
        ];
        const nextKey = key + weights[i];
        const current = next.get(nextKey);
        const order = current ? compareValues(total, current.cost) : -1;
        if (current && order === 0) {
          current.ways += ways;
        } else if (order < 0) {
          const nextCounts = [...counts];
          nextCounts[i]++;
          next.set(nextKey, { counts: nextCounts, cost: total, ways });
        }
      }
    }
    layer = next;
  }

  let best: CountingResult | null = null;
  for (const { counts, cost, ways } of layer.values()) {
    if (POSITIONS.some((_, i) => counts[i] !== limits[i])) continue;
    const spread = doubledSpread({
      setter: counts[5],
      outside: counts[6],
      middle: counts[7],
      opposite: counts[8],
      libero: counts[9],
    });
    const value: LineupValue = [...cost, spread];
    const order = best ? compareValues(value, best.value) : -1;
    if (best && order === 0) best = { value, ways: best.ways + ways };
    else if (order < 0) best = { value, ways };
  }
  if (!best) throw new Error("No valid lineup exists");
  return best;
}
