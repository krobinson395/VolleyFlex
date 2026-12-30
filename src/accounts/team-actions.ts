"use server";

import { refresh } from "next/cache";
import { nameError } from "@/pickup/entry";
import { changeAs, type Problem } from "./change";
import { forgetInvite, readKeptInvite } from "./invite-cookie";
import { ACCOUNTS_OFF, TEAM_UNAVAILABLE, TOO_MANY_TEAMS } from "./messages";
import { isCode } from "./session";
import { isAccountsOn } from "./supabase";
import { isTeamId } from "./teams";
import { isPlace } from "./time-zones";

// Anyone can call these directly with any arguments, so each argument is
// `unknown` until it has been checked. `userId` says whose account the form or button
// was opened for.

/** Empty when it worked, apart from what the action gives back. */
export interface TeamResult extends Problem {
  errors?: { name?: string; timeZone?: string };
}

/** What the database answers. */
const REFUSALS = new Map<string, TeamResult>([
  ["too_many_teams", { message: TOO_MANY_TEAMS }],
  ["team_unavailable", { message: `${TEAM_UNAVAILABLE}.` }],
  // Only if the checks in this file ever differ from the database's.
  ["invalid_name", { errors: { name: "Choose a different name." } }],
  ["invalid_time_zone", { errors: { timeZone: "Choose a different time zone." } }],
]);

function readTeam(form: FormData) {
  const text = (field: string) => {
    const value = form.get(field);
    return typeof value === "string" ? value : "";
  };
  const name = text("name").trim();
  const timeZone = text("timeZone");
  const errors = {
    name: nameError(name, false),
    timeZone: isPlace(timeZone) ? undefined : "Choose a time zone.",
  };
  return {
    args: { p_name: name, p_time_zone: timeZone },
    errors: errors.name || errors.timeZone ? errors : null,
  };
}

/** Creates a team with this person as its captain, and gives back its ID. */
export async function createTeam(
  userId: unknown,
  form: unknown,
): Promise<TeamResult & { teamId?: string }> {
  if (!isAccountsOn() || !(form instanceof FormData)) return { message: ACCOUNTS_OFF };
  const { args, errors } = readTeam(form);
  if (errors) return { errors };
  const { data, refused } = await changeAs(userId, "create_team", args, REFUSALS);
  return refused ?? { teamId: data as string };
}

/** Changes the name and time zone of a team. */
export async function saveTeam(
  userId: unknown,
  teamId: unknown,
  form: unknown,
): Promise<TeamResult> {
  if (!isAccountsOn() || !(form instanceof FormData)) return { message: ACCOUNTS_OFF };
  const { args, errors } = readTeam(form);
  if (errors) return { errors };
  return changeAsCaptain(userId, teamId, "save_team", args);
}

/** Replaces the invite link, so that the old one stops working. */
export async function resetInvite(userId: unknown, teamId: unknown): Promise<TeamResult> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  return changeAsCaptain(userId, teamId, "reset_invite", {});
}

async function changeAsCaptain(
  userId: unknown,
  teamId: unknown,
  name: string,
  args: object,
): Promise<TeamResult> {
  if (!isTeamId(teamId)) return { message: `${TEAM_UNAVAILABLE}.` };
  const { refused } = await changeAs(userId, name, { p_team_id: teamId, ...args }, REFUSALS);
  if (refused) return refused;
  // Only now, because a new page could replace the form and what was typed in it.
  refresh();
  return {};
}

const INVITE_HAS_CHANGED = { hasChanged: true };
const INVITE_REFUSALS = new Map([
  ["invite_unavailable", INVITE_HAS_CHANGED],
  ["team_full", INVITE_HAS_CHANGED],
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

/** Takes the invite that was kept while signing in off the account page. */
export async function dismissInvite(): Promise<void> {
  if (!isAccountsOn()) return;
  await forgetInvite();
  // Also when the cookie was gone already, for example because the hour is over.
  refresh();
}
