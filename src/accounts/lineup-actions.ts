"use server";

import { refresh } from "next/cache";
import { MAX_PLAYERS } from "@/matching/rules";
import type { Placement } from "@/matching/types";
import { readChoices, type Choices } from "@/pickup/entry";
import { changeAs, type Problem } from "./change";
import { isDay } from "./games";
import {
  describeTooFewByNow,
  isEnough,
  type LineupDraft,
  type SentPlayer,
} from "./lineup-form";
import type { Numbers } from "./lineups";
import { makeLineup, type ReadyPlayer } from "./make-lineup";
import {
  ACCOUNTS_OFF,
  CANT_BE_SAVED,
  GAME_HAS_STARTED,
  GAME_WAS_CANCELLED,
  LINEUP_HAS_CHANGED,
  LINEUP_NOT_UNDONE,
  NOTHING_GENERATED,
  TOO_LATE_TO_UNDO,
} from "./messages";
import { isAccountsOn } from "./supabase";
import { isId } from "./teams";

// Anyone can call these directly with any arguments, as with those in game-actions.ts.

const HAS_CHANGED: Problem = { message: LINEUP_HAS_CHANGED, isOutdated: true };
/** What to answer when the page only has to show how things are now. */
const IS_GONE = "is gone";

const PUBLISH_REFUSALS = new Map<string, Problem | typeof IS_GONE>([
  ["game_unavailable", IS_GONE],
  ["game_cancelled", { message: GAME_WAS_CANCELLED, isOutdated: true }],
  ["game_started", { message: GAME_HAS_STARTED, isOutdated: true }],
  // The game was moved to another day.
  ["answers_open", HAS_CHANGED],
  ["lineup_changed", HAS_CHANGED],
  // Only if the checks in the form ever differ from the database's.
  ["lineup_invalid", { message: CANT_BE_SAVED }],
]);

/** The version of a lineup, as the form got it. */
const isVersion = (version: unknown) => version === null || isId(version);

/** The parts of each entry in a list that can be a team's players, and `null` for any other. */
function readList<Key extends string>(
  list: unknown,
  keys: readonly Key[],
): Record<Key, unknown>[] | null {
  if (!Array.isArray(list) || list.length > MAX_PLAYERS) return null;
  return (list as unknown[]).map((one) => {
    const entry = Object(one) as Record<Key, unknown>;
    return Object.fromEntries(keys.map((key) => [key, entry[key]])) as Record<Key, unknown>;
  });
}

const SENT_KEYS = [
  "playerId",
  "position",
  "isSub",
  "isPlaceChosen",
  "firstChoice",
  "secondChoice",
  "missPoints",
  "subAppearances",
] as const satisfies (keyof SentPlayer)[];

/**
 * Whether it's something short and simple. A small request can hold lists inside lists, or the same
 * long text many times, that only get huge once they are sent on.
 */
const isSmall = (value: unknown) =>
  value === null ||
  ["boolean", "number"].includes(typeof value) ||
  // An ID is the longest text.
  (typeof value === "string" && value.length <= 36);

/**
 * Publishes what is in the captain's form (LOCK-10). `players` are `SentPlayer`s, and the database
 * checks everything about them. Afterwards, or if this person can't change the lineup anymore, the
 * page shows how things are now.
 */
export async function publishLineup(
  userId: unknown,
  gameId: unknown,
  version: unknown,
  players: unknown,
): Promise<Problem> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  if (isId(gameId)) {
    if (!isVersion(version)) return HAS_CHANGED;
    const sent = readList(players, SENT_KEYS);
    if (!sent?.every((player) => Object.values(player).every(isSmall))) {
      return { message: CANT_BE_SAVED };
    }
    const args = { p_game_id: gameId, p_version: version, p_players: sent };
    const { refused } = await changeAs(userId, "publish_lineup", args, PUBLISH_REFUSALS);
    if (refused && refused !== IS_GONE) return refused;
  }
  refresh();
  return {};
}

/** Empty when the page only has to show how things are now. */
export interface WorkOutResult extends Problem {
  workedOut?: {
    places: Placement[];
    /** What everyone on the team has now, by their ID. */
    numbers: Record<string, Numbers>;
  };
}

/**
 * Runs the matching for everyone who is coming in the captain's form (LOCK-6), and saves nothing.
 * `coming` has their IDs, and the choices that the captain entered. Those only count for someone
 * who didn't answer that they're coming.
 */
export async function workOutLineup(
  userId: unknown,
  gameId: unknown,
  version: unknown,
  coming: unknown,
): Promise<WorkOutResult> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  const showNow = () => {
    refresh();
    return {};
  };
  if (!isId(gameId)) return showNow();
  const args = { p_game_id: gameId };
  const noRefusals = new Map<string, Problem>();
  const { data, refused } = await changeAs(userId, "get_lineup_draft", args, noRefusals);
  // Nothing was going to be saved, so a lost answer doesn't matter.
  if (refused) return { ...refused, isLost: false };
  const draft = data as LineupDraft | null;
  if (!draft) return showNow();
  if (draft.version !== version) return HAS_CHANGED;

  const sent = readComing(coming);
  if (!sent) return { message: CANT_BE_SAVED };
  const players: ReadyPlayer[] = [];
  for (const [id, entered] of sent) {
    const player = draft.players.find((one) => one.id === id);
    // They have left the team.
    if (!player) return HAS_CHANGED;
    const { answer, missPoints, subAppearances } = player;
    const choices = answer ?? (entered && { ...entered, willingToSub: false });
    if (!choices) return { message: CANT_BE_SAVED };
    players.push({ id, ...choices, missPoints, subAppearances });
  }
  const numbers = Object.fromEntries(
    draft.players.map(({ id, missPoints, subAppearances }) => [id, { missPoints, subAppearances }]),
  );
  return { workedOut: { places: makeLineup(gameId, players), numbers } };
}

/**
 * Who is coming, each once, with what the captain entered for them, or `null` if that isn't
 * allowed. `null` for something that isn't a list of enough players.
 */
function readComing(coming: unknown): Map<string, Choices | null> | null {
  const list = readList(coming, ["playerId", "firstChoice", "secondChoice"]);
  if (!list) return null;
  const sent = new Map<string, Choices | null>();
  for (const { playerId, ...entered } of list) {
    if (!isId(playerId)) return null;
    sent.set(playerId, readChoices(new Map(Object.entries(entered))).choices);
  }
  return isEnough(sent.size) ? sent : null;
}

const TOO_FEW = "too few";
const CLOSE_REFUSALS = new Map<string, Problem | typeof IS_GONE | typeof TOO_FEW>([
  ["game_unavailable", IS_GONE],
  ["game_cancelled", IS_GONE],
  ["game_started", IS_GONE],
  ["day_changed", { message: NOTHING_GENERATED, isOutdated: true }],
  ["too_few_players", TOO_FEW],
]);

/**
 * Generates the lineup before its time (LOCK-14), in two steps: closes answers, and then publishes
 * a lineup. `day` is the one that the page showed. Trying again is safe. Afterwards, or if that
 * isn't possible anymore, the page shows how things are now.
 */
export async function generateLineup(
  userId: unknown,
  gameId: unknown,
  day: unknown,
): Promise<Problem> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  if (isId(gameId) && isDay(day)) {
    const args = { p_game_id: gameId, p_day: day };
    const { refused, details } = await changeAs(userId, "close_answers", args, CLOSE_REFUSALS);
    if (refused === TOO_FEW) {
      return { message: describeTooFewByNow(Number(details)), isOutdated: true };
    }
    if (refused && refused !== IS_GONE) return refused;
    const problem = refused ? null : await publishFirst(userId, gameId);
    if (problem) return problem;
  }
  refresh();
  return {};
}

const TRY_AGAIN = "try again";
const FIRST_REFUSALS = new Map<string, typeof IS_GONE | typeof TRY_AGAIN>([
  ["game_unavailable", IS_GONE],
  ["game_cancelled", IS_GONE],
  ["game_started", IS_GONE],
  // It was undone already.
  ["answers_open", IS_GONE],
  // Someone has left the team, or the job in the database was first.
  ["lineup_changed", TRY_AGAIN],
  ["lineup_invalid", TRY_AGAIN],
]);

/**
 * Makes and publishes the lineup of a game that has none yet, from everyone's answers. Leaves one
 * that is there as it is. If it can't be published, the game is like any other whose answers have
 * closed, so that isn't a problem.
 */
async function publishFirst(userId: unknown, gameId: string): Promise<Problem | null> {
  for (let turn = 0; turn < 3; turn += 1) {
    const args = { p_game_id: gameId };
    const noRefusals = new Map<string, Problem>();
    const read = await changeAs(userId, "get_lineup_draft", args, noRefusals);
    if (read.refused) return read.refused;
    const draft = read.data as LineupDraft | null;
    if (!draft || draft.version !== null) return null;

    const players = draft.players.flatMap(({ id, answer, missPoints, subAppearances }) =>
      answer ? [{ id, ...answer, missPoints, subAppearances }] : [],
    );
    const places = makeLineup(gameId, players);
    const sent = players.map(({ id, missPoints, subAppearances }): SentPlayer => {
      const place = places.find(({ playerId }) => playerId === id);
      return {
        playerId: id,
        position: place?.position ?? null,
        isSub: place?.isSub ?? false,
        isPlaceChosen: false,
        // The database uses their answer.
        firstChoice: null,
        secondChoice: null,
        missPoints,
        subAppearances,
      };
    });
    const { refused } = await changeAs(
      userId,
      "publish_lineup",
      { p_game_id: gameId, p_version: null, p_players: sent },
      FIRST_REFUSALS,
    );
    if (!refused || refused === IS_GONE) return null;
    if (refused !== TRY_AGAIN) return refused;
  }
  return null;
}

const UNDO_REFUSALS = new Map<string, Problem | typeof IS_GONE>([
  ["game_unavailable", IS_GONE],
  ["game_cancelled", IS_GONE],
  ["game_started", IS_GONE],
  ["too_late", { message: TOO_LATE_TO_UNDO, isOutdated: true }],
  ["lineup_changed", { message: LINEUP_NOT_UNDONE, isOutdated: true }],
]);

/**
 * Undoes `generateLineup`, with every change since (LOCK-15). `version` is the one of the lineup
 * that the page showed, or `null` without one. Afterwards, or if that isn't possible anymore, the
 * page shows how things are now.
 */
export async function undoLineup(
  userId: unknown,
  gameId: unknown,
  version: unknown,
): Promise<Problem> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  if (isId(gameId)) {
    if (!isVersion(version)) return { message: LINEUP_NOT_UNDONE, isOutdated: true };
    const args = { p_game_id: gameId, p_version: version };
    const { refused } = await changeAs(userId, "reopen_answers", args, UNDO_REFUSALS);
    if (refused && refused !== IS_GONE) return refused;
  }
  refresh();
  return {};
}
