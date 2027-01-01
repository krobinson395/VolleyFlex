/**
 * "Generate lineup now" (LOCK-14): what its question says, and the two steps on the server. See
 * docs/design/locking.md. What the database does is in supabase/tests/generate_early.test.sql, and the
 * page in tests/e2e/generate-early.spec.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { matchLineup } from "@/matching";
import type { Choice, Placement } from "@/matching/types";

/** The names that the site has to use. Nothing else here depends on them. */
type Texts = {
  /** How many are coming, and how many didn't answer. Only asked with at least 5. */
  describeTurnout(comingCount: number, noAnswerCount: number): string;
  /** What to say if there are fewer than 5 once the captain says yes. */
  describeTooFewByNow(comingCount: number): string;
};
type Actions = {
  /** `day` is the one that the page showed. Empty when the page only has to show how things are now. */
  generateLineup(userId: unknown, gameId: unknown, day: unknown): Promise<{ message?: string; isLost?: boolean }>;
};
const TEXTS = "@/accounts/lineup-form";
const ACTIONS = "@/accounts/lineup-actions";

describe("LOCK-14: who is coming", () => {
  it.each([
    [8, 2, "8 players are coming. 2 haven't answered, and count as not coming."],
    [5, 1, "5 players are coming. 1 hasn't answered, and counts as not coming."],
    [14, 0, "14 players are coming."],
  ])("%i, and %i who didn't answer", async (coming, noAnswer, text) => {
    expect(((await import(TEXTS)) as Texts).describeTurnout(coming, noAnswer)).toBe(text);
  });

  it.each([
    [4, "Only 4 players are coming by now, and it takes 5. Nothing was generated."],
    [1, "Only 1 player is coming by now, and it takes 5. Nothing was generated."],
    [0, "Nobody is coming by now, and it takes 5. Nothing was generated."],
  ])("only %i by now", async (coming, text) => {
    expect(((await import(TEXTS)) as Texts).describeTooFewByNow(coming)).toBe(text);
  });
});

// A made-up database, which answers each call in `changeAs`

type DraftPlayer = { id: string; isComing: boolean; answer: object | null; missPoints: number; subAppearances: number };
type Sent = Placement & { isPlaceChosen: boolean; missPoints: number; subAppearances: number };
const database = vi.hoisted(() => ({
  version: null as string | null,
  players: [] as DraftPlayer[],
  /** What closing and each try to publish are refused with. After those, it works. */
  closing: "",
  publishing: [] as string[],
  /** Runs before each try to publish. */
  meanwhile: () => {},
  calls: [] as { name: string; args: Record<string, unknown> }[],
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/accounts/supabase", () => ({ isAccountsOn: () => true }));
vi.mock("@/accounts/change", () => ({
  changeAs: async (_: unknown, name: string, args: Record<string, unknown>, refusals: Map<string, unknown>) => {
    database.calls.push({ name, args });
    if (name === "get_lineup_draft") {
      return { data: structuredClone({ version: database.version, players: database.players }) };
    }
    if (name === "publish_lineup") database.meanwhile();
    const refusal = name === "close_answers" ? database.closing : database.publishing.shift();
    if (!refusal) return { data: null };
    // As the real one does for anything that it has no answer to.
    return { refused: refusals.get(refusal) ?? { message: "We can't reach our database right now.", isLost: true } };
  },
}));

const GAME = "3f0e1c52-7a4b-4c7e-9a51-6d2b8f1e0a94";
const DAY = "2027-01-16";
const idOf = (turn: number) => `00000000-0000-4000-8000-00000000000${turn}`;
const CHOICES: [first: Choice, second: Choice | null, sub: boolean, missPoints: number, subAppearances: number][] = [
  ["libero", "setter", false, 4, 0],
  ["setter", "middle", false, 0, 0],
  ["middle", "setter", true, 0, 1],
  ["outside", "libero", false, 5, 0],
  ["outside", "opposite", false, 0, 2],
  ["fill", null, false, 0, 0],
  ["fill", null, false, 0, 3],
  ["libero", "setter", false, 2, 0],
];
const player = (turn: number): DraftPlayer => {
  const [firstChoice, secondChoice, willingToSub, missPoints, subAppearances] = CHOICES[turn];
  return { id: idOf(turn), isComing: true, answer: { firstChoice, secondChoice, willingToSub }, missPoints, subAppearances };
};
/** What the job in the database would get for these players. */
const jobsLineup = (turns: number[], seed = GAME, without = {}) =>
  matchLineup(
    turns.map((turn) => {
      const [first, second, willingToSub, missPoints, subAppearances] = CHOICES[turn];
      return { id: idOf(turn), first, second, willingToSub, missPoints, subAppearances, ...without };
    }),
    seed,
  );
const sorted = <Place extends Placement>(places: Place[]) =>
  places
    .map(({ playerId, position, isSub }) => ({ playerId, position, isSub }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId));
const published = () => database.calls.filter(({ name }) => name === "publish_lineup").map(({ args }) => args);
const sentIn = (args: Record<string, unknown>) => args.p_players as Sent[];
const generate = async (gameId = GAME) =>
  ((await import(ACTIONS)) as Actions).generateLineup("someone", gameId, DAY);

const ALL = CHOICES.map((_, turn) => turn);
beforeEach(() => {
  const silent: DraftPlayer = { id: idOf(9), isComing: false, answer: null, missPoints: 0, subAppearances: 0 };
  Object.assign(database, {
    version: null, players: [...ALL.map(player), silent], closing: "", publishing: [], meanwhile: () => {}, calls: [],
  });
  refresh.mockClear();
});

it("LOCK-14 M-8: answers are closed for the day on the page, and then the lineup is the job's, each time", async () => {
  // Otherwise this wouldn't notice another seed, or numbers that are left out.
  expect(sorted(jobsLineup(ALL, "another game"))).not.toEqual(sorted(jobsLineup(ALL)));
  for (const without of [{ missPoints: 0 }, { subAppearances: 0 }]) {
    expect(sorted(jobsLineup(ALL, GAME, without))).not.toEqual(sorted(jobsLineup(ALL)));
  }
  for (const gameId of [GAME, GAME.toUpperCase()]) {
    database.calls = [];
    expect(await generate(gameId)).toEqual({});
    expect(database.calls[0]).toEqual({ name: "close_answers", args: { p_game_id: gameId, p_day: DAY } });
    expect(published()).toHaveLength(1);
    const [args] = published();
    expect(args.p_version).toBeNull();
    expect(sorted(sentIn(args))).toEqual(sorted(jobsLineup(ALL)));
    expect(sentIn(args).some(({ isPlaceChosen }) => isPlaceChosen), "nobody chose a place").toBe(false);
    expect(sentIn(args).find(({ playerId }) => playerId === idOf(3))).toMatchObject({ missPoints: 5, subAppearances: 0 });
  }
  expect(refresh).toHaveBeenCalled();
});

it("LOCK-14 LOCK-11: if someone leaves before it is published, the lineup is made again for whoever is left", async () => {
  // First the last player leaves, and then another one.
  database.publishing = ["lineup_changed", "lineup_changed"];
  database.meanwhile = () => {
    const left = [ALL.length - 1, 0][published().length - 1];
    database.players = database.players.filter(({ id }) => id !== idOf(left));
  };
  expect(await generate()).toEqual({});
  expect(published()).toHaveLength(3);
  expect(sorted(sentIn(published()[2]))).toEqual(sorted(jobsLineup(ALL.slice(1, -1))));
});

it("LOCK-14: if it can't be published each time, it stops, and the page shows how things are now", async () => {
  database.publishing = Array(50).fill("lineup_changed");
  expect(await generate()).toEqual({});
  // "At most 3 times" can be read as 3 in all, or as 3 more.
  expect(published().length).toBeGreaterThanOrEqual(3);
  expect(published().length).toBeLessThanOrEqual(4);
  expect(refresh).toHaveBeenCalled();
});

it("LOCK-14 LOCK-10: a lineup that is there by now is never replaced, as when trying again after a lost answer", async () => {
  database.version = "b1f7a2d0-52c6-4d0b-8f7e-0c9d3a6e4b18";
  expect(await generate()).toEqual({});
  expect(published()).toEqual([]);
  expect(refresh).toHaveBeenCalled();
});

it("LOCK-14: when answers can't be closed, no lineup is published", async () => {
  for (const refusal of ["day_changed", "too_few_players", "game_started", "game_cancelled", "game_unavailable"]) {
    database.closing = refusal;
    const { isLost } = await generate();
    expect(isLost, `${refusal} has an answer of its own`).toBeFalsy();
    expect(published(), refusal).toEqual([]);
  }
});
