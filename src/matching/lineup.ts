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
 * The best lineup under M-7, with one placement per player in the order given.
 * `seed` is the game's ID, and decides ties.
 */
export function matchLineup(
  players: readonly Player[],
  seed: string,
): Placement[] {
  checkPlayers(players);
  const places = placesFor(players.length);
  // Sorting means list order can't matter, even if two random totals are equal.
  const sorted = [...players].sort((a, b) => (a.id < b.id ? -1 : 1));
  const costs = sorted.map((player) =>
    places.map((place) => costOf(player, place, players.length, seed)),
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
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new RangeError(
      `A lineup needs ${MIN_PLAYERS} to ${MAX_PLAYERS} players, not ${players.length}`,
    );
  }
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
 * Every starting place, and every sub place M-2 allows. With 8 or more players
 * there can be more places than players, so some sub places stay empty.
 */
function placesFor(attending: number): Place[] {
  return POSITIONS.filter(
    (position) => attending >= PLACES[position].minAttending,
  ).flatMap((position) => {
    const { starters, maxSubs } = PLACES[position];
    const places = new Array<Place>(starters).fill({ position, subNumber: 0 });
    if (attending > FULL_LINEUP) {
      for (let subNumber = 1; subNumber <= maxSubs; subNumber++) {
        places.push({ position, subNumber });
      }
    }
    return places;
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
  seed: string,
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
    // Step 6: a random number for this player in this place. The lowest total
    // wins, so a tie only changes if the tied lineups themselves do.
    hash(JSON.stringify([seed, player.id, position, isSub])),
  ]);
}

/**
 * How much a position's nth sub adds to "subs squared divided by starting
 * places". Doubled, to stay a whole number with 1 or 2 starting places.
 */
function spreadCost(position: Position, subNumber: number): number {
  const added = subNumber ** 2 - (subNumber - 1) ** 2;
  return (2 * added) / PLACES[position].starters;
}

/**
 * Combines costs into one number, most important first, so that a later cost
 * only matters when the earlier totals are equal. Each has 64 bits to itself.
 * A total over 14 players stays below 2^58, so it can't spill into the next.
 */
function inOrder(costs: readonly (number | bigint)[]): bigint {
  const bitsPerCost = BigInt(64);
  return costs.reduce<bigint>(
    (total, cost) => (total << bitsPerCost) + BigInt(cost),
    BigInt(0),
  );
}
