/** Pickup teams: M-11 to M-14 in docs/MATCHING.md. */
import { hash } from "./hash";
import { fillPlaces, randomTieBreak } from "./lineup";
import { MAX_PLAYERS, MIN_PLAYERS } from "./rules";
import { POSITIONS, type Placement, type Player } from "./types";

/** A player's place, and which team it is on. Teams are numbered from 1. */
export interface TeamPlacement extends Placement {
  team: number;
}

/**
 * The fewest and most teams these players can make (M-11), and how many to
 * suggest (M-14). `null` when there are too few for one team.
 */
export function teamCounts(
  playerCount: number,
): { min: number; max: number; suggested: number } | null {
  if (playerCount < MIN_PLAYERS) return null;
  let suggested = Math.floor(playerCount / 6);
  if (playerCount < 10) suggested = 1;
  else if (playerCount <= 17) suggested = 2;
  return {
    min: Math.ceil(playerCount / MAX_PLAYERS),
    max: Math.floor(playerCount / MIN_PLAYERS),
    suggested,
  };
}

/** Whether these players can make this many teams. Takes anything as a number. */
export function canMakeTeams(
  playerCount: number,
  teamCount: unknown,
): teamCount is number {
  const counts = teamCounts(playerCount);
  return (
    counts !== null &&
    typeof teamCount === "number" &&
    Number.isInteger(teamCount) &&
    teamCount >= counts.min &&
    teamCount <= counts.max
  );
}

/** M-11: as equal as possible, largest first. */
export function teamSizes(playerCount: number, teamCount: number): number[] {
  return Array.from({ length: teamCount }, (_, i) =>
    Math.ceil((playerCount - i) / teamCount),
  );
}

/**
 * Splits players into teams, each with a full lineup, in the order given. A new
 * seed can change both who wins ties and who plays together.
 */
export function matchTeams(
  players: readonly Player[],
  teamCount: number,
  seed: string,
): TeamPlacement[] {
  checkTeamCount(players, teamCount);
  const placements = fillPlaces(
    withoutHistory(players),
    teamSizes(players.length, teamCount),
    randomTieBreak(seed),
  );
  const teamOf = deal(placements, teamCount, seed);
  return placements.map((placement) => ({
    ...placement,
    team: teamOf.get(placement.playerId)!,
  }));
}

/** Whether another seed can give a different result, under `isSameResult`. */
export function hasOtherResult(
  players: readonly Player[],
  teamCount: number,
): boolean {
  checkTeamCount(players, teamCount);
  // Two teams can always trade their Setters.
  if (teamCount > 1) return true;

  const group = withoutHistory(players);
  const best = fillPlaces(group, [players.length], () => 0);
  // Of all the best lineups, this finds the one that differs from the first the
  // most. If even that one is the same, there is no other.
  const places = new Set(best.map(placeKey));
  const mostDifferent = fillPlaces(group, [players.length], (placement) =>
    places.has(placeKey(placement)) ? 1 : 0,
  );
  return mostDifferent.some((placement) => !places.has(placeKey(placement)));
}

/** Whether the same people play together in the same places. */
export function isSameResult(
  a: readonly TeamPlacement[],
  b: readonly TeamPlacement[],
): boolean {
  return resultKey(a) === resultKey(b);
}

/** The same for every numbering of the teams and every order of the list. */
function resultKey(result: readonly TeamPlacement[]): string {
  const teams = new Map<number, string[]>();
  for (const placement of result) {
    const members = teams.get(placement.team) ?? [];
    teams.set(placement.team, [...members, placeKey(placement)]);
  }
  const keys = [...teams.values()].map((members) => JSON.stringify(members.sort()));
  return JSON.stringify(keys.sort());
}

const placeKey = ({ playerId, position, isSub }: Placement) =>
  JSON.stringify([playerId, position, isSub]);

function checkTeamCount(players: readonly Player[], teamCount: number): void {
  if (!canMakeTeams(players.length, teamCount)) {
    throw new RangeError(
      `${players.length} players can't make ${teamCount} teams`,
    );
  }
}

/** M-12: nobody in pickup has a history. */
const withoutHistory = (players: readonly Player[]): Player[] =>
  players.map((player) => ({ ...player, missPoints: 0, subAppearances: 0 }));

/**
 * M-13: gives each player a team, one team after the other, like dealing cards.
 * The starters come first, position by position, and then the subs. The places
 * run out in the same order as the turns, so this alone makes every lineup
 * complete, gives the first teams the extra players, and keeps subs at the same
 * position as far apart as possible.
 */
function deal(
  placements: readonly Placement[],
  teamCount: number,
  seed: string,
): Map<string, number> {
  const random = (...parts: string[]) =>
    hash(JSON.stringify([seed, "deal", ...parts]));
  // Subs' positions come in a random order too. Otherwise the same ones would
  // always share a team.
  const order = ({ playerId, position, isSub }: Placement) => [
    isSub ? 1 : 0,
    isSub ? random(position) : POSITIONS.indexOf(position),
    random(position, playerId),
  ];
  const cards = placements
    .map((placement) => ({
      playerId: placement.playerId,
      order: order(placement),
    }))
    .sort((a, b) => {
      const i = a.order.findIndex((value, j) => value !== b.order[j]);
      // The IDs keep the order of the list from ever mattering.
      if (i < 0) return a.playerId < b.playerId ? -1 : 1;
      return a.order[i] - b.order[i];
    });
  return new Map(
    cards.map(({ playerId }, turn) => [playerId, (turn % teamCount) + 1]),
  );
}
