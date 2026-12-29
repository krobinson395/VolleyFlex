import {
  choicesForGame,
  NEITHER_CHOICE_MISS_POINTS,
  resultOf,
  SECOND_CHOICE_MISS_POINTS,
} from "./rules";
import type { History, Placement, Player, Position } from "./types";

/**
 * Each player's miss points and sub appearances after a game (M-4). `players`
 * is everyone who attended, as they stood before it.
 */
export function updateHistory(
  players: readonly Player[],
  lineup: readonly Placement[],
): History[] {
  const placements = new Map(lineup.map((p) => [p.playerId, p]));
  return players.map((player) => {
    const placement = placements.get(player.id);
    if (!placement) throw new Error(`Player ${player.id} is not in the lineup`);
    return {
      playerId: player.id,
      missPoints: missPointsAfter(player, placement.position, players.length),
      subAppearances: player.subAppearances + (placement.isSub ? 1 : 0),
    };
  });
}

function missPointsAfter(
  player: Player,
  position: Position,
  attending: number,
): number {
  const choices = choicesForGame(player, attending);
  switch (resultOf(choices, position)) {
    case "first choice":
      return choices.movedUp ? player.missPoints : 0;
    case "second choice":
      return player.missPoints + SECOND_CHOICE_MISS_POINTS;
    case "neither choice":
      return player.missPoints + NEITHER_CHOICE_MISS_POINTS;
    case "fill alone":
      return player.missPoints;
  }
}
