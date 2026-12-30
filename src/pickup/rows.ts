import type { HostedEntry } from "./entry";

/** A player in the host's list. */
export interface Row {
  player: HostedEntry;
  /** No longer in the session, but the host still has a form open for them. */
  isGone: boolean;
}

/**
 * The host's list for the players there are now. Someone who has gone keeps their
 * place in it while their form is open.
 */
export function updateRows(
  rows: readonly Row[],
  players: readonly HostedEntry[],
  openIds: ReadonlySet<string>,
): Row[] {
  const next: Row[] = players.map((player) => ({ player, isGone: false }));
  let place = 0;
  for (const { player } of rows) {
    const index = next.findIndex((row) => row.player.id === player.id);
    if (index >= 0) {
      place = index + 1;
    } else if (openIds.has(player.id)) {
      next.splice(place, 0, { player, isGone: true });
      place += 1;
    }
  }
  return next;
}
