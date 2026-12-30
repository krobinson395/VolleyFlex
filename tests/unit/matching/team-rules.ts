/**
 * The pickup rules in docs/MATCHING.md (M-11 to M-14), written out for the
 * tests from the document alone, never from the engine.
 *
 * `sizes` lists the team sizes, largest first. The functions in spec-rules.ts
 * that take the number attending are given the largest size instead: a position
 * is in the day's lineup if any team has it (M-5), and the sub bonus applies if
 * any team has more than 7 players (M-12). Both are true of the largest team if
 * they are true of any.
 */
import {
  POSITIONS,
  type Placement,
  type Player,
  type Position,
} from "@/matching/types";
import {
  countPlaces,
  lineupProblems,
  playerCost,
  startingPlaces,
  SUB_LIMITS,
  subCount,
} from "./spec-rules";

export type TeamPlacement = Placement & { team: number };

/** M-11: as equal as possible, largest first. */
export function splitSizes(playerCount: number, teamCount: number): number[] {
  const sizes = new Array<number>(teamCount).fill(0);
  for (let i = 0; i < playerCount; i++) sizes[i % teamCount]++;
  return sizes;
}

/** M-12: the places on all teams together. The sub limits are per team. */
export function pooledPlaces(sizes: readonly number[]) {
  const sum = (count: (size: number) => number) =>
    sizes.reduce((total, size) => total + count(size), 0);
  const forEach = (count: (position: Position) => number) =>
    Object.fromEntries(POSITIONS.map((p) => [p, count(p)])) as Record<Position, number>;
  return {
    starters: forEach((p) => sum((size) => startingPlaces(size)[p])),
    subLimits: forEach((p) => sum((size) => Math.min(SUB_LIMITS[p], subCount(size)))),
    totalSubs: sum(subCount),
  };
}

/** Everything about a set of teams that breaks M-1, M-2, M-11 or M-13. */
export function teamProblems(
  players: readonly Player[],
  teamCount: number,
  result: readonly TeamPlacement[],
): string[] {
  const teams = Array.from({ length: teamCount }, (_, i) =>
    result.filter(({ team }) => team === i + 1),
  );
  const problems: string[] = [];
  const order = (list: string[]) => list.join(", ");
  const placed = order(result.map(({ playerId }) => playerId));
  const expected = order(players.map(({ id }) => id));
  if (placed !== expected) problems.push(`placed ${placed} but expected ${expected}`);

  const sizes = teams.map((team) => team.length).sort((a, b) => b - a);
  const expectedSizes = splitSizes(players.length, teamCount);
  if (order(sizes.map(String)) !== order(expectedSizes.map(String))) {
    problems.push(`team sizes ${sizes}, expected ${expectedSizes}`);
  }
  teams.forEach((team, i) => {
    const members = players.filter(({ id }) => team.some((p) => p.playerId === id));
    for (const problem of lineupProblems(members, team)) {
      problems.push(`team ${i + 1}: ${problem}`);
    }
  });

  // M-13. An even split is always possible, because every team has either the
  // same number of subs or one more, and the limits are the same for each.
  for (const position of POSITIONS) {
    const subs = teams.map((team) => countPlaces(team).subs[position]);
    if (Math.max(...subs) - Math.min(...subs) > 1) {
      problems.push(`subs at ${position} are split ${subs}`);
    }
  }
  return problems;
}

/**
 * Whether some other way to fill the places is better under steps 1 to 5 of
 * M-7. Independent of the engine, exact, and quick for any number of players
 * with no miss points or past sub appearances, which pickup never has.
 *
 * Any better lineup can be reached by moving players around in a circle: one
 * takes the next one's place, and so on back to the first. If the number of
 * subs at two positions changes, the circle runs through an extra stop that
 * stands for step 5. So the lineup is the best one exactly when no circle has a
 * total cost below zero. The shortest paths between all places show that.
 */
export function canBeImproved(
  players: readonly Player[],
  sizes: readonly number[],
  lineup: readonly Placement[],
): boolean {
  const { subLimits } = pooledPlaces(sizes);
  const { subs } = countPlaces(lineup);
  // Later steps can never add up to 2,048 along a path, so they can't hide an
  // earlier one, and the whole number stays exact.
  const inOrder = (steps: readonly number[]) =>
    steps.reduce((total, step) => total * 4096 + step, 0);

  const places = POSITIONS.flatMap((position) => [
    { position, isSub: false },
    { position, isSub: true },
  ]);
  const spreadStop = places.length;
  const cost = Array.from({ length: spreadStop + 1 }, () =>
    new Array<number>(spreadStop + 1).fill(Infinity),
  );
  const byId = new Map(players.map((p) => [p.id, p]));
  for (const { playerId, position, isSub } of lineup) {
    const costs = places.map((place) => {
      const [outside, priority, score] = playerCost(
        byId.get(playerId)!,
        sizes[0],
        place.position,
        place.isSub,
      );
      return inOrder([outside, priority, score, 0]);
    });
    const from = places.findIndex(
      (place) => place.position === position && place.isSub === isSub,
    );
    places.forEach((_, to) => {
      if (to !== from) cost[from][to] = Math.min(cost[from][to], costs[to] - costs[from]);
    });
  }
  places.forEach(({ position, isSub }, i) => {
    if (!isSub) return;
    // Step 5, doubled: positions with one starting place count twice as much.
    const weight = position === "outside" || position === "middle" ? 1 : 2;
    const count = subs[position];
    if (count < subLimits[position]) cost[i][spreadStop] = weight * (2 * count + 1);
    if (count > 0) cost[spreadStop][i] = -weight * (2 * count - 1);
  });

  for (let via = 0; via <= spreadStop; via++) {
    for (let from = 0; from <= spreadStop; from++) {
      for (let to = 0; to <= spreadStop; to++) {
        cost[from][to] = Math.min(cost[from][to], cost[from][via] + cost[via][to]);
      }
    }
    if (cost.some((row, i) => row[i] < 0)) return true;
  }
  return false;
}
