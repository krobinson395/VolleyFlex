"use server";

import { refresh } from "next/cache";
import { changeAs, type Check, type Problem } from "./change";
import { forgetInvite, readKeptInvite } from "./invite-cookie";
import { ACCOUNTS_OFF, CANT_BE_SAVED, hasChangedMessage, TOO_MANY_TEAMS } from "./messages";
import { isCode } from "./session";
import { isAccountsOn } from "./supabase";
import { isId, isKnown, readTeam, teamContent, type Team, type TeamErrors } from "./teams";

// Anyone can call these directly with any arguments, so each argument is
// `unknown` until it has been checked. `userId` says whose account the form or button
// was opened for.

/** Empty when it worked, apart from what the action gives back. */
export interface TeamResult extends Problem {
  errors?: TeamErrors;
}

// Only if the checks in this file ever differ from the database's.
const MISTAKES: [string, TeamResult][] = [
  ["invalid_name", { errors: { name: "Choose a different name." } }],
  ["invalid_time_zone", { errors: { timeZone: "Choose a different time zone." } }],
  ["invalid_lineup_time", { message: CANT_BE_SAVED }],
];
const CREATE_REFUSALS = new Map<string, TeamResult>([
  ["too_many_teams", { message: TOO_MANY_TEAMS }],
  ...MISTAKES,
]);

/** Things have changed since the page was opened. */
interface Changed {
  hasChanged: true;
  /** Whether that is because this person isn't on the team, or doesn't lead it. */
  isUnavailable?: true;
}
const HAS_CHANGED: Changed = { hasChanged: true };
const CHANGE_REFUSALS = new Map<string, TeamResult | HandOverResult | Changed>([
  ["team_unavailable", { hasChanged: true, isUnavailable: true }],
  ["player_unavailable", HAS_CHANGED],
  ["is_captain", HAS_CHANGED],
  ["too_many_teams", { leadsTooMany: true }],
  ...MISTAKES,
]);

/** Creates a team with this person as its captain, and gives back its ID. */
export async function createTeam(
  userId: unknown,
  form: unknown,
): Promise<TeamResult & { teamId?: string }> {
  if (!isAccountsOn() || !(form instanceof FormData)) return { message: ACCOUNTS_OFF };
  const { args, errors } = readTeam(form);
  if (errors) return { errors };
  const { data, refused } = await changeAs(userId, "create_team", args, CREATE_REFUSALS);
  return refused ?? { teamId: data as string };
}

/**
 * Changes the name, the time zone and the time for lineups of a team, unless something else has changed them since
 * the form was opened. `known` has its `teamContent` from then, and of each time that got no
 * answer.
 */
export async function saveTeam(
  userId: unknown,
  teamId: unknown,
  known: unknown,
  form: unknown,
): Promise<TeamResult> {
  if (!isAccountsOn() || !(form instanceof FormData)) return { message: ACCOUNTS_OFF };
  const { args, content, errors } = readTeam(form);
  if (errors) return { errors };
  return changeTeam(userId, teamId, "save_team", args, {
    name: "get_team",
    args: { p_team_id: teamId },
    refuse(data) {
      const now = data as Team | null;
      // The database refuses this itself.
      if (!now?.isCaptain) return;
      if (isKnown(teamContent(now), known, content)) return;
      return { message: hasChangedMessage("team"), isOutdated: true };
    },
  });
}

/** Replaces the invite link, so that the old one stops working. */
export async function resetInvite(userId: unknown, teamId: unknown): Promise<Problem> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  return changeTeam(userId, teamId, "reset_invite", {});
}

/** Takes a player off the team, and replaces the invite link. */
export async function removePlayer(
  userId: unknown,
  teamId: unknown,
  playerId: unknown,
): Promise<Problem> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  return changePlayer(userId, teamId, playerId, "remove_player");
}

export interface HandOverResult extends Problem {
  /** Whether the other person can't lead another team. */
  leadsTooMany?: boolean;
}

/** Makes another player the captain. */
export async function handOverTeam(
  userId: unknown,
  teamId: unknown,
  playerId: unknown,
): Promise<HandOverResult> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  return changePlayer(userId, teamId, playerId, "hand_over_team");
}

export interface LeavingResult extends Problem {
  /** Whether they aren't on the team anymore, so that the page has to go. */
  hasLeft?: boolean;
}

/** Takes this person off the team. `isRetry` says whether an earlier answer got lost. */
export async function leaveTeam(
  userId: unknown,
  teamId: unknown,
  isRetry: unknown,
): Promise<LeavingResult> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  return leave(userId, teamId, "leave_team", isRetry);
}

/** Deletes the team for good. `isRetry` says whether an earlier answer got lost. */
export async function deleteTeam(
  userId: unknown,
  teamId: unknown,
  isRetry: unknown,
): Promise<LeavingResult> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  return leave(userId, teamId, "delete_team", isRetry);
}

/**
 * Runs one of the functions for a team. Then, or if things have changed since the page
 * was opened, the page changes to show how they are now, and the result is empty.
 */
async function changeTeam(
  userId: unknown,
  teamId: unknown,
  name: string,
  args: object,
  check?: Check<TeamResult>,
): Promise<TeamResult & HandOverResult> {
  if (isId(teamId)) {
    const allArgs = { p_team_id: teamId, ...args };
    const { refused } = await changeAs(userId, name, allArgs, CHANGE_REFUSALS, check);
    if (refused && !("hasChanged" in refused)) return refused;
  }
  // Only now, because a new page could replace the form and what was typed in it.
  refresh();
  return {};
}

async function changePlayer(
  userId: unknown,
  teamId: unknown,
  playerId: unknown,
  name: string,
): Promise<HandOverResult> {
  // A made-up ID means nobody on the team, which the page then shows.
  return changeTeam(userId, isId(playerId) ? teamId : null, name, {
    p_player_id: playerId,
  });
}

async function leave(
  userId: unknown,
  teamId: unknown,
  name: string,
  isRetry: unknown,
): Promise<LeavingResult> {
  if (isId(teamId)) {
    const args = { p_team_id: teamId };
    const { refused } = await changeAs(userId, name, args, CHANGE_REFUSALS);
    if (!refused) return { hasLeft: true };
    if (!("hasChanged" in refused)) return refused;
    // It worked the first time.
    if (isRetry === true && refused.isUnavailable) return { hasLeft: true };
  }
  refresh();
  return {};
}

const INVITE_REFUSALS = new Map([
  ["invite_unavailable", HAS_CHANGED],
  ["team_full", HAS_CHANGED],
]);

/**
 * Joins the team that an invite is for, and gives back its ID. If the link was reset or
 * the team is full, the page changes to say so.
 */
export async function joinTeam(
  userId: unknown,
  code: unknown,
): Promise<Problem & { teamId?: string }> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  if (!isCode(code)) {
    refresh();
    return {};
  }
  const args = { p_code: code };
  const { data, refused } = await changeAs(userId, "join_team", args, INVITE_REFUSALS);
  if (!refused) {
    // Another invite that was kept is still to be answered.
    if ((await readKeptInvite()) === code) await forgetInvite();
    return { teamId: data as string };
  }
  if (!("hasChanged" in refused)) return refused;
  refresh();
  return {};
}

/** Takes the invite that was kept while signing in off the dashboard. */
export async function dismissInvite(): Promise<void> {
  if (!isAccountsOn()) return;
  await forgetInvite();
  // Also when the cookie was gone already, for example because the hour is over.
  refresh();
}
