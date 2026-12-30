import type { Placed, TeamPlace, TeamsStatus } from "./teams";

/** The teams that a page of the host shows. */
export interface ShownTeams {
  teamsStatus: TeamsStatus;
  players: readonly ({ id: string } & Placed)[];
}

/**
 * Whether the teams were made again since. Players who only joined or left
 * don't count, because that doesn't make new teams.
 */
export function hasNewTeams(before: ShownTeams, now: ShownTeams): boolean {
  // Players can get the same places again. Only making teams ends "outdated".
  if (before.teamsStatus === "outdated" && now.teamsStatus === "current") return true;
  const places = new Map(before.players.map(({ id, placement }) => [id, placement]));
  return now.players.some(
    ({ id, placement }) => placement !== null && !isSamePlace(placement, places.get(id)),
  );
}

const isSamePlace = (one: TeamPlace, other: TeamPlace | null | undefined) =>
  one.team === other?.team &&
  one.position === other.position &&
  one.isSub === other.isSub;
