import { cheapestAssignment } from "./assignment";
import { hash } from "./hash";
import {
  choicesForGame,
  FULL_LINEUP,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLACES,
  priorityOf,
  resultOf,
  UNWILLING_SUB_PENALTY,
} from "./rules";
import { POSITIONS, type Placement, type Player, type Position } from "./types";

/** One place a player can be given. */
interface Place {
  position: Position;
  /** 0 for a starter, 1 for the position's first sub, 2 for its second... */
  subNumber: number;
}

/**
 * Step 6 of M-7: what it costs to give a player a place, when that decides
 * between lineups that are equal so far. The lowest total wins.
 */
export type TieBreak = (placement: Placement) => number;

/**
 * The best lineup under M-7, with one placement per player in the order given.
 * `seed` is the game's ID, and decides ties.
 */
export function matchLineup(
  players: readonly Player[],
  seed: string,
): Placement[] {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new RangeError(
      `A lineup needs ${MIN_PLAYERS} to ${MAX_PLAYERS} players, not ${players.length}`,
    );
  }
  return fillPlaces(players, [players.length], randomTieBreak(seed));
}

/**
 * A random number for each player in each place. A tie only changes if the tied
 * lineups themselves do.
 */
export function randomTieBreak(seed: string): TieBreak {
  return ({ playerId, position, isSub }) =>
    hash(JSON.stringify([seed, playerId, position, isSub]));
}

/**
 * Fills the places on all teams in one calculation (M-7, M-12), without saying
 * who is on which team. `teamSizes` must be possible sizes that add up to the
 * number of players. Gives one placement per player in the order given.
 */
export function fillPlaces(
  players: readonly Player[],
  teamSizes: readonly number[],
  tieBreak: TieBreak,
): Placement[] {
  checkPlayers(players);
  const places = placesFor(teamSizes);
  // A position is in the day's lineup, and there are subs, if any team has them.
  const attending = Math.max(...teamSizes);
  // Sorting means list order can't matter, even if two random totals are equal.
  const sorted = [...players].sort((a, b) => (a.id < b.id ? -1 : 1));
  const costs = sorted.map((player) =>
    places.map((place) => costOf(player, place, attending, tieBreak)),
  );
  const chosen = new Map(
    cheapestAssignment(costs).map((column, row) => [
      sorted[row].id,
      places[column],
    ]),
  );
  return players.map(({ id }) => {
    const { position, subNumber } = chosen.get(id)!;
    return { playerId: id, position, isSub: subNumber > 0 };
  });
}

function checkPlayers(players: readonly Player[]): void {
  if (new Set(players.map((p) => p.id)).size < players.length) {
    throw new Error("Two players have the same ID");
  }
  for (const { id, first, second } of players) {
    const isValid =
      first === "fill" ? second === null : second !== null && second !== first;
    if (!isValid) {
      throw new Error(`Player ${id} has invalid choices: ${first}, ${second}`);
    }
  }
}

/**
 * Every starting place, and every sub place M-2 allows, on all teams. Teams with
 * 8 or more players can have more places than players, so some sub places stay
 * empty.
 */
function placesFor(teamSizes: readonly number[]): Place[] {
  return POSITIONS.flatMap((position) => {
    const { starters, maxSubs, minAttending } = PLACES[position];
    const teams = teamSizes.filter((size) => size >= minAttending).length;
    const teamsWithSubs = teamSizes.filter((size) => size > FULL_LINEUP).length;
    return [
      ...new Array<Place>(starters * teams).fill({ position, subNumber: 0 }),
      ...Array.from({ length: maxSubs * teamsWithSubs }, (_, i) => ({
        position,
        subNumber: i + 1,
      })),
    ];
  });
}

/**
 * What it costs to give a player a place, so that the lineup with the lowest
 * total is the best one under M-7. Every step is a sum over the players, which
 * is what makes this an assignment problem.
 */
function costOf(
  player: Player,
  { position, subNumber }: Place,
  attending: number,
  tieBreak: TieBreak,
): bigint {
  const isSub = subNumber > 0;
  const result = resultOf(choicesForGame(player, attending), position);
  const priority = priorityOf(player, attending);
  const isOutsideTopTwo = result === "neither choice";

  return inOrder([
    // M-1: using the fewest sub places fills every starting place.
    isSub ? 1 : 0,
    // Step 1
    isOutsideTopTwo ? 1 : 0,
    // Step 2
    isOutsideTopTwo ? priority : 0,
    // Step 3, negative because a high score is good.
    (result === "first choice" ? -priority : BigInt(0)) +
      BigInt(isSub && !player.willingToSub ? UNWILLING_SUB_PENALTY : 0),
    // Step 4
    isSub ? player.subAppearances : 0,
    // Step 5
    isSub ? spreadCost(position, subNumber) : 0,
    // Step 6
    tieBreak({ playerId: player.id, position, isSub }),
  ]);
}

/**
 * How much a position's nth sub adds to "subs squared divided by starting
 * places". Doubled, to stay a whole number with 1 or 2 starting places. This is
 * for one team. With several, every cost would be divided by the number of teams,
 * because they all have every position if any has subs. That changes nothing.
 */
function spreadCost(position: Position, subNumber: number): number {
  const added = subNumber ** 2 - (subNumber - 1) ** 2;
  return (2 * added) / PLACES[position].starters;
}

/**
 * Combines costs into one number, most important first, so that a later cost
 * only matters when the earlier totals are equal. Each has 64 bits to itself.
 * A total over 42 players stays below 2^59, so it can't spill into the next.
 */
function inOrder(costs: readonly (number | bigint)[]): bigint {
  const bitsPerCost = BigInt(64);
  return costs.reduce<bigint>(
    (total, cost) => (total << bitsPerCost) + BigInt(cost),
    BigInt(0),
  );
}
