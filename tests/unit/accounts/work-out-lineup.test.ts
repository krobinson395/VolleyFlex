/**
 * "Work it out again" (LOCK-6) hands the matching the same things about each player as the job does
 * at lock. A mistake in that gives a wrong lineup without any message, and is hard to see in a
 * browser. Who can use it, and what the page does with it, is in tests/e2e/change-lineup*.spec.ts.
 */
import { expect, test, vi } from "vitest";
import { matchLineup } from "@/matching";
import type { Placement, Player } from "@/matching/types";

const database = vi.hoisted(() => ({ draft: {} }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("@/accounts/supabase", () => ({ isAccountsOn: () => true }));
vi.mock("@/accounts/change", () => ({ changeAs: async () => ({ data: database.draft }) }));

const GAME = "3f0e1c52-7a4b-4c7e-9a51-6d2b8f1e0a94";
const VERSION = "b1f7a2d0-52c6-4d0b-8f7e-0c9d3a6e4b18";
const idOf = (turn: number) => `00000000-0000-4000-8000-00000000000${turn}`;

// The last one didn't answer, and has the choices that the captain enters.
const players: Player[] = (
  [
    ["libero", "setter", false, 4, 0],
    ["setter", "middle", false, 0, 0],
    ["middle", "setter", true, 0, 1],
    ["outside", "libero", false, 5, 0],
    ["outside", "opposite", false, 0, 2],
    ["middle", "opposite", false, 0, 0],
    ["libero", "opposite", false, 0, 3],
    ["middle", "libero", true, 0, 0],
    ["outside", "opposite", false, 0, 0],
  ] as const
).map(([first, second, willingToSub, missPoints, subAppearances], turn) => ({
  id: idOf(turn), first, second, willingToSub, missPoints, subAppearances,
}));
const ADDED = players.length - 1;
const sorted = (lineup: Placement[]) => [...lineup].sort((a, b) => a.playerId.localeCompare(b.playerId));
const match = (changes: Partial<Player>, seed = GAME) =>
  sorted(matchLineup(players.map((player) => ({ ...player, ...changes })), seed));

test("LOCK-6 M-4 M-6 M-7 working a lineup out counts everyone's choices, miss points, times as a sub and offer to be one", async () => {
  // Otherwise this wouldn't notice that one of them is missing.
  for (const missing of [{ missPoints: 0 }, { subAppearances: 0 }, { willingToSub: false }]) {
    expect(match(missing), `without ${Object.keys(missing)}`).not.toEqual(match({}));
  }
  expect(match({}, "another game")).not.toEqual(match({}));

  database.draft = {
    version: VERSION,
    players: players.map(({ id, first, second, willingToSub, missPoints, subAppearances }, turn) => ({
      id, missPoints, subAppearances,
      answer: turn === ADDED ? null : { firstChoice: first, secondChoice: second, willingToSub },
    })),
  };
  // Choices that are sent for someone with their own answer don't count.
  const coming = players.map(({ id, first, second }, turn) => ({
    playerId: id,
    firstChoice: turn === ADDED ? first : "libero",
    secondChoice: turn === ADDED ? second : "fill",
  }));
  const { workOutLineup } = await import("@/accounts/lineup-actions");
  const { workedOut } = await workOutLineup("someone", GAME, VERSION, coming);
  expect(sorted(workedOut!.places)).toEqual(match({}));
  expect(workedOut!.numbers[idOf(3)]).toEqual({ missPoints: 5, subAppearances: 0 });
  expect(workedOut!.numbers[idOf(6)]).toEqual({ missPoints: 0, subAppearances: 3 });
});
