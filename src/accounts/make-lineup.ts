import "server-only";
import { matchLineup } from "@/matching";
import { MIN_PLAYERS } from "@/matching/rules";
import type { Placement, Player } from "@/matching/types";
import type { Choices } from "@/pickup/entry";

/** Someone who is coming, in the words of the database. */
export type ReadyPlayer = Choices & Omit<Player, "first" | "second">;

/** Runs the matching for a game. Empty when too few are coming. */
export const makeLineup = (gameId: string, players: ReadyPlayer[]): Placement[] =>
  players.length < MIN_PLAYERS
    ? []
    : matchLineup(
        players.map(({ firstChoice, secondChoice, ...player }) => ({
          ...player,
          first: firstChoice,
          second: secondChoice,
        })),
        // As the database writes it, so that the captain gets the same lineup as the job (M-8).
        gameId.toLowerCase(),
      );
