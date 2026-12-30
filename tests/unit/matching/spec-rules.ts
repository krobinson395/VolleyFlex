/**
 * The rules in docs/MATCHING.md, written out for the tests.
 *
 * Written from the document alone, never from the engine. Both comparison
 * solvers use this file, so solvers.test.ts checks it against hand-worked
 * results first.
 */
import {
  POSITIONS,
  type Placement,
  type Player,
  type Position,
} from "@/matching/types";

/** The "Lineup places" table. */
export function startingPlaces(attending: number): Record<Position, number> {
  return {
    setter: 1,
    outside: 2,
    middle: 2,
    opposite: attending >= 6 ? 1 : 0,
    libero: attending >= 7 ? 1 : 0,
  };
}

export function subCount(attending: number): number {
  return Math.max(0, attending - 7);
}

/** M-2. */
export const SUB_LIMITS: Record<Position, number> = {
  setter: 0,
  outside: 3,
  middle: 3,
  opposite: 1,
  libero: 1,
};

export interface EffectiveChoices {
  /** `null` when the player counts as Fill alone. */
  first: Position | null;
  second: Position | "fill" | null;
}

/** M-5: replaces choices that aren't in the day's lineup. */
export function effectiveChoices(
  player: Player,
  attending: number,
): EffectiveChoices {
  const places = startingPlaces(attending);
  const specific = [player.first, player.second].filter(
    (choice): choice is Position =>
      choice !== null && choice !== "fill" && places[choice] > 0,
  );
  if (specific.length === 0) return { first: null, second: null };
  return { first: specific[0], second: specific[1] ?? "fill" };
}

/** M-6. */
export function priorityOf(player: Player, attending: number): number {
  const bonus = player.willingToSub && attending > 7 ? 4 : 0;
  return 1 + player.missPoints + bonus;
}

/**
 * Steps 1 to 5 of M-7 as separate numbers, each arranged so lower is better:
 *
 * 0. players outside their top two
 * 1. their total priority
 * 2. the score, negated
 * 3. past sub appearances of the chosen subs
 * 4. the spread of subs, doubled to keep it a whole number
 */
export type LineupValue = readonly [number, number, number, number, number];

/** One player's part of steps 1 to 4. */
export type PlayerCost = readonly [number, number, number, number];

export function playerCost(
  player: Player,
  attending: number,
  position: Position,
  isSub: boolean,
): PlayerCost {
  const { first, second } = effectiveChoices(player, attending);
  const priority = priorityOf(player, attending);
  const fillAlone = first === null;
  const outsideTopTwo =
    !fillAlone && position !== first && second !== "fill" && position !== second;
  const penalty = isSub && !player.willingToSub ? 4 : 0;
  const gain = !fillAlone && position === first ? priority : 0;
  return [
    outsideTopTwo ? 1 : 0,
    outsideTopTwo ? priority : 0,
    penalty - gain,
    isSub ? player.subAppearances : 0,
  ];
}

/** Step 5, doubled. Setter is left out because it never has a sub. */
export function doubledSpread(subs: Record<Position, number>): number {
  return (
    subs.outside ** 2 +
    subs.middle ** 2 +
    2 * subs.opposite ** 2 +
    2 * subs.libero ** 2
  );
}

export function compareValues(
  a: readonly number[],
  b: readonly number[],
): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

export function countPlaces(lineup: readonly Placement[]) {
  const empty = () =>
    Object.fromEntries(POSITIONS.map((p) => [p, 0])) as Record<Position, number>;
  const starters = empty();
  const subs = empty();
  for (const { position, isSub } of lineup) {
    (isSub ? subs : starters)[position]++;
  }
  return { starters, subs };
}

/** Everything about a lineup that breaks M-1 or M-2. Empty when it is valid. */
export function lineupProblems(
  players: readonly Player[],
  lineup: readonly Placement[],
): string[] {
  const problems: string[] = [];
  const attending = players.length;

  const placed = lineup.map((p) => p.playerId).sort();
  const expected = players.map((p) => p.id).sort();
  if (JSON.stringify(placed) !== JSON.stringify(expected)) {
    problems.push(`placed ${placed.join(", ")} but expected ${expected.join(", ")}`);
  }
  for (const { playerId, position, isSub } of lineup) {
    if (!POSITIONS.includes(position)) {
      problems.push(`${playerId} has an unknown position: ${position}`);
    }
    if (typeof isSub !== "boolean") {
      problems.push(`${playerId} has isSub ${String(isSub)}`);
    }
  }

  const { starters, subs } = countPlaces(lineup);
  const places = startingPlaces(attending);
  for (const position of POSITIONS) {
    if (starters[position] !== places[position]) {
      problems.push(
        `${starters[position]} starters at ${position}, expected ${places[position]}`,
      );
    }
    if (subs[position] > SUB_LIMITS[position]) {
      problems.push(
        `${subs[position]} subs at ${position}, limit ${SUB_LIMITS[position]}`,
      );
    }
  }
  const totalSubs = lineup.filter((p) => p.isSub).length;
  if (totalSubs !== subCount(attending)) {
    problems.push(`${totalSubs} subs, expected ${subCount(attending)}`);
  }
  return problems;
}

/** Steps 1 to 5 for a complete lineup, or for several teams' places together. */
export function valueOf(
  players: readonly Player[],
  lineup: readonly Placement[],
  attending = players.length,
): LineupValue {
  const byId = new Map(players.map((p) => [p.id, p]));
  const total = [0, 0, 0, 0];
  for (const { playerId, position, isSub } of lineup) {
    const player = byId.get(playerId);
    if (!player) throw new Error(`Unknown player in lineup: ${playerId}`);
    playerCost(player, attending, position, isSub).forEach((cost, i) => {
      total[i] += cost;
    });
  }
  return [
    total[0],
    total[1],
    total[2],
    total[3],
    doubledSpread(countPlaces(lineup).subs),
  ];
}

export function gotFirstChoice(
  player: Player,
  attending: number,
  lineup: readonly Placement[],
): boolean {
  const { first } = effectiveChoices(player, attending);
  const placement = lineup.find((p) => p.playerId === player.id);
  return first !== null && placement?.position === first;
}
