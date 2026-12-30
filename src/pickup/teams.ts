/** Making and describing the teams of a pickup session. */
import { randomUUID } from "node:crypto";
import {
  canMakeTeams,
  hasOtherResult,
  isSameResult,
  matchTeams,
  teamCounts,
  teamSizes,
} from "@/matching/teams";
import { PLACES } from "@/matching/rules";
import { POSITIONS, type Player, type Position } from "@/matching/types";
import { CHOICE_LABELS, type Entry } from "./entry";

/** A player's place on a team. Teams are numbered from 1. */
export interface TeamPlace {
  team: number;
  position: Position;
  isSub: boolean;
}

export interface Placed {
  /** `null` for someone who isn't on a team. */
  placement: TeamPlace | null;
}

/** "outdated" when the players have changed since. `null` when there are no teams. */
export type TeamsStatus = "current" | "outdated" | null;

/** How many teams there are. 0 when nobody is on one. */
export const teamCountOf = (players: readonly Placed[]): number =>
  Math.max(0, ...players.map(({ placement }) => placement?.team ?? 0));

export interface TeamOption {
  count: number;
  /** Such as "2 teams of 7 and 6". */
  label: string;
}

/** Every number of teams these players can make. Empty when they are too few. */
export function teamOptions(playerCount: number): TeamOption[] {
  const counts = teamCounts(playerCount);
  if (!counts) return [];
  return Array.from({ length: counts.max - counts.min + 1 }, (_, i) => {
    const count = counts.min + i;
    const sizes = [...new Set(teamSizes(playerCount, count))].join(" and ");
    return { count, label: `${count} ${count === 1 ? "team" : "teams"} of ${sizes}` };
  });
}

/** The number to start from: what there is now, or else what is suggested. */
export function startingTeamCount(players: readonly Placed[]): number {
  const current = teamCountOf(players);
  if (canMakeTeams(players.length, current)) return current;
  return teamCounts(players.length)?.suggested ?? 1;
}

/** What a player is told about their own place. */
export function describePlace(
  { team, position, isSub }: TeamPlace,
  isOnlyTeam: boolean,
): string {
  const label = CHOICE_LABELS[position];
  if (isOnlyTeam) return isSub ? `You're a sub at ${label}` : `You're playing ${label}`;
  return `You're on Team ${team}, ${isSub ? "as a sub at" : "playing"} ${label}`;
}

/** What a player who has joined is told at the top of the page. */
export function describeStanding(
  placement: TeamPlace | null,
  status: TeamsStatus,
  isOnlyTeam: boolean,
): { place: string | null; note: string | null } {
  if (placement) {
    return {
      place: describePlace(placement, isOnlyTeam),
      note:
        status === "outdated"
          ? "The players have changed since, so this may change."
          : null,
    };
  }
  return {
    place: null,
    note: status
      ? "You don't have a place yet. The host needs to reshuffle."
      : "The host will assign positions. Come back to this page to see yours.",
  };
}

/**
 * The starting places on a team that nobody has anymore, because someone left.
 * The size a team was made with isn't stored. So a missing Opposite or Libero
 * only counts when the others show that there was one, by the "Lineup places"
 * table in docs/MATCHING.md.
 */
export function openPlaces(
  members: readonly Pick<TeamPlace, "position" | "isSub">[],
): Position[] {
  const hasSubs = members.some(({ isSub }) => isSub);
  const hasLibero = hasSubs || members.some(({ position }) => position === "libero");
  const wasThere: Record<Position, boolean> = {
    setter: true,
    outside: true,
    middle: true,
    opposite: hasLibero,
    libero: hasLibero,
  };
  return POSITIONS.filter((position) => wasThere[position]).flatMap((position) => {
    const taken = members.filter(
      (member) => member.position === position && !member.isSub,
    ).length;
    return new Array<Position>(Math.max(0, PLACES[position].starters - taken)).fill(position);
  });
}

/**
 * Makes new teams, with a place for each player in the order given. If the teams
 * they have are current, the new ones are different, or `null` if no others are
 * as good.
 */
export function newTeams(
  players: readonly (Entry & Placed)[],
  status: TeamsStatus,
  teamCount: number,
): TeamPlace[] | null {
  // The engine only needs IDs that differ, so names and tokens stay out of it.
  const group = players.map(
    (player, index): Player => ({
      id: String(index),
      first: player.firstChoice,
      second: player.secondChoice,
      willingToSub: player.willingToSub,
      missPoints: 0,
      subAppearances: 0,
    }),
  );
  const draw = () => matchTeams(group, teamCount, randomUUID());

  let result = draw();
  if (status === "current") {
    const current = players.flatMap(({ placement }, index) =>
      placement ? [{ playerId: String(index), ...placement }] : [],
    );
    if (isSameResult(result, current) && !hasOtherResult(group, teamCount)) return null;
    // At least every second draw is different, so this never takes long.
    while (isSameResult(result, current)) result = draw();
  }
  return result.map(({ team, position, isSub }) => ({ team, position, isSub }));
}
