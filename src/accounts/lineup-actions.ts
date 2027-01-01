"use server";

import { refresh } from "next/cache";
import { readChoices, type Choices } from "@/pickup/entry";
import { changeAs, type Problem } from "./change";
import { isEnough, type LineupDraft } from "./lineup-form";
import type { Numbers, Place } from "./lineups";
import { makeLineup, type ReadyPlayer } from "./make-lineup";
import {
  ACCOUNTS_OFF,
  CANT_BE_SAVED,
  GAME_HAS_STARTED,
  GAME_WAS_CANCELLED,
  LINEUP_HAS_CHANGED,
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
    const args = { p_game_id: gameId, p_version: version, p_players: players ?? null };
    const { refused } = await changeAs(userId, "publish_lineup", args, PUBLISH_REFUSALS);
    if (refused && refused !== IS_GONE) return refused;
  }
  refresh();
  return {};
}

/** Where someone plays, and the numbers that decided it. */
export type WorkedOut = Place & Numbers & { playerId: string };

/** Empty when the page only has to show how things are now. */
export interface WorkOutResult extends Problem {
  places?: WorkedOut[];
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
  const numbers = new Map(players.map((player) => [player.id, player]));
  return {
    places: makeLineup(gameId, players).map((place) => {
      const { missPoints, subAppearances } = numbers.get(place.playerId)!;
      return { ...place, missPoints, subAppearances };
    }),
  };
}

/**
 * Who is coming, each once, with what the captain entered for them, or `null` if that isn't
 * allowed. `null` for something that isn't a list of enough players.
 */
function readComing(coming: unknown): Map<string, Choices | null> | null {
  if (!Array.isArray(coming)) return null;
  const sent = new Map<string, Choices | null>();
  for (const one of coming as unknown[]) {
    const entered = new Map(Object.entries(Object(one)));
    const id = entered.get("playerId");
    if (!isId(id)) return null;
    sent.set(id, readChoices(entered).choices);
  }
  return isEnough(sent.size) ? sent : null;
}
