"use server";

import { refresh } from "next/cache";
import { changeAs, type Check, type Problem } from "./change";
import { gameContent, readGame, type Game, type GameErrors } from "./games";
import { ACCOUNTS_OFF, hasChangedMessage } from "./messages";
import { isAccountsOn } from "./supabase";
import { isId, isKnown } from "./teams";

// Anyone can call these directly with any arguments, so each argument is
// `unknown` until it has been checked. `userId` says whose account the form or button
// was opened for.

/** Empty when it worked, apart from what the action gives back. */
export interface GameResult extends Problem {
  errors?: GameErrors;
}

export interface AddResult extends GameResult {
  isAdded?: true;
  /** Whether an earlier try added it, and something else has changed it since. */
  wasAdded?: true;
}

/** What to answer when the page only has to show how things are now. */
const HAS_CHANGED = "has changed";
const SAVE_REFUSALS = new Map<string, GameResult | typeof HAS_CHANGED>([
  ["team_unavailable", HAS_CHANGED],
  ["game_unavailable", HAS_CHANGED],
  [
    "game_started",
    { message: "This game has started, so it can't be changed anymore.", isOutdated: true },
  ],
  [
    "game_cancelled",
    { message: "This game was cancelled, so it can't be changed anymore.", isOutdated: true },
  ],
  // Only if the checks in `readGame` ever differ from the database's.
  ["invalid_game", { message: "Something here can't be saved. Change it and try again." }],
  [
    "start_in_past",
    { errors: { day: "This has already passed. Choose a time in the future." } },
  ],
  ["start_too_far", { errors: { day: "Choose a date within the next 2 years." } }],
  [
    "schedule_full",
    { message: "This team has 500 games, which is the most it can have." },
  ],
  [
    "too_many_games",
    {
      message:
        "This team already has 50 games coming up, counting cancelled ones, and that's the most it can have.",
    },
  ],
]);
const CANCEL_REFUSALS = new Map<string, typeof HAS_CHANGED>([
  ["game_unavailable", HAS_CHANGED],
  ["game_started", HAS_CHANGED],
]);

/**
 * What both forms for a game do. `known` has the `gameContent` of everything that the form
 * started with or may have saved. If the game is there and says something else by now, the
 * answer is `changed`, unless it already is what the form asks for.
 */
async function save(
  userId: unknown,
  teamId: unknown,
  gameId: unknown,
  known: unknown,
  form: unknown,
  changed: AddResult,
): Promise<AddResult | "saved" | typeof HAS_CHANGED> {
  if (!isAccountsOn() || !(form instanceof FormData)) return { message: ACCOUNTS_OFF };
  const { args, content, errors } = readGame(form);
  if (errors) return { errors };
  if (!isId(teamId) || !isId(gameId)) return HAS_CHANGED;
  const allArgs = { p_team_id: teamId, p_game_id: gameId, ...args };
  const check: Check<AddResult> = {
    name: "get_game",
    args: { p_game_id: gameId },
    refuse(data) {
      const now = data as Game | null;
      // The database refuses these itself, and says more.
      if (!now?.isCaptain || now.hasStarted || now.isCancelled) return;
      if (isKnown(gameContent(now), known, content)) return;
      return changed;
    },
  };
  const { refused } = await changeAs(userId, "save_game", allArgs, SAVE_REFUSALS, check);
  return refused ?? "saved";
}

/**
 * Adds a game. The ID comes from the form, so that sending it again after a lost answer
 * never adds a second one. `known` has the `gameContent` of each time that got no answer.
 */
export async function addGame(
  userId: unknown,
  teamId: unknown,
  gameId: unknown,
  known: unknown,
  form: unknown,
): Promise<AddResult> {
  const answer = await save(userId, teamId, gameId, known, form, { wasAdded: true });
  if (answer === "saved") return { isAdded: true };
  if (answer !== HAS_CHANGED) return answer;
  refresh();
  return {};
}

/**
 * Changes a game, unless something else has changed it since the form was opened. `known`
 * has its `gameContent` from then, and of each time that got no answer. Afterwards, or if
 * this person can't change it anymore, the page shows how things are now.
 */
export async function changeGame(
  userId: unknown,
  teamId: unknown,
  gameId: unknown,
  known: unknown,
  form: unknown,
): Promise<GameResult> {
  const answer = await save(userId, teamId, gameId, known, form, {
    message: hasChangedMessage("game"),
    isOutdated: true,
  });
  if (typeof answer !== "string") return answer;
  // Only now, because a new page could replace the form and what was typed in it.
  refresh();
  return {};
}

/**
 * Cancels a game. Then, or if that isn't possible anymore, the page changes to show how
 * things are now.
 */
export async function cancelGame(userId: unknown, gameId: unknown): Promise<Problem> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  if (isId(gameId)) {
    const args = { p_game_id: gameId };
    const { refused } = await changeAs(userId, "cancel_game", args, CANCEL_REFUSALS);
    if (refused && refused !== HAS_CHANGED) return refused;
  }
  refresh();
  return {};
}
