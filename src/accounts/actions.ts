"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { nameError } from "@/pickup/entry";
import { changeAs, type Problem } from "./change";
import { forgetInvite, keepInvite } from "./invite-cookie";
import { ACCOUNTS_OFF, UNREACHABLE } from "./messages";
import { changingVisitor, getAccount, isCode, siteOf } from "./session";
import {
  askSupabase,
  COOKIE_PATH,
  isAccountsOn,
  isSignInCookie,
  UnreachableError,
} from "./supabase";

// Anyone can call these directly with any arguments, so each argument is
// `unknown` until it has been checked.

/** Empty when it worked. */
export interface ProfileResult extends Problem {
  errors?: { displayName?: string; isAdult?: string };
}

const NOT_ADULT = "Tick this box to confirm you're 18 or older.";

/** What the database answers. */
const REFUSALS = new Map<string, ProfileResult>([
  ["not_adult", { errors: { isAdult: NOT_ADULT } }],
  // Only if the check in this file ever differs from the database's.
  ["invalid_name", { errors: { displayName: "Choose a different name." } }],
]);

/**
 * Gives back the address to send the browser to, which leads to Google. On an invite,
 * `inviteCode` says which one to show on the account page afterwards.
 */
export async function startSignIn(
  inviteCode?: unknown,
): Promise<{ address?: string; message?: string }> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  const visitor = await changingVisitor();
  try {
    const { data } = await askSupabase(visitor, (supabase) =>
      supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          // Supabase only sends people back to addresses on its own list.
          redirectTo: `${siteOf(visitor.headers)}/account/callback`,
          // Phones and computers are shared, so people always choose their account.
          queryParams: { prompt: "select_account" },
        },
      }),
    );
    if (data.url) {
      if (isCode(inviteCode)) await keepInvite(inviteCode);
      return { address: data.url };
    }
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
  }
  return { message: UNREACHABLE };
}

/**
 * Saves the display name. `userId` says whose account the form was opened for, and
 * `isNew` whether it asked about age. Neither is trusted: the session says whose name
 * is saved, and the database whether they had to confirm their age.
 */
export async function saveProfile(
  userId: unknown,
  isNew: unknown,
  form: unknown,
): Promise<ProfileResult> {
  if (!isAccountsOn() || !(form instanceof FormData)) return { message: ACCOUNTS_OFF };
  const entered = form.get("displayName");
  const displayName = typeof entered === "string" ? entered.trim() : "";
  const isAdult = form.has("isAdult");
  const badName = nameError(displayName, true);
  if (badName || (isNew && !isAdult)) {
    return {
      errors: { displayName: badName, isAdult: isNew && !isAdult ? NOT_ADULT : undefined },
    };
  }

  const args = { p_display_name: displayName, p_is_adult: isAdult };
  const { refused } = await changeAs(userId, "save_my_profile", args, REFUSALS);
  const result: ProfileResult = refused ?? {};
  // Only when it worked, or when the form has to ask about age after all. Otherwise a new
  // page could replace the form and what was typed in it.
  if (Object.keys(result).length === 0 || result.errors?.isAdult) refresh();
  return result;
}

const DELETE_REFUSALS = new Map([["is_captain", { isCaptain: true }]]);

/**
 * Deletes this person's account for good, and signs them out on this device. If they lead
 * a team by now, nothing is deleted, and the page changes to show that.
 */
export async function deleteAccount(
  userId: unknown,
): Promise<Problem & { isDeleted?: boolean; isCaptain?: boolean }> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  const { refused } = await changeAs(userId, "delete_my_account", {}, DELETE_REFUSALS);
  if (refused && !("isCaptain" in refused)) return refused;
  // Without asking Supabase to sign out. The session went with the account, and Supabase
  // would only write about them in its sign-in log again.
  if (!refused) await forgetSession();
  refresh();
  return refused ?? { isDeleted: true };
}

/** Shows how things are now on the page that asks for it, also for someone who is signed out. */
export async function updatePage(): Promise<void> {
  if (!isAccountsOn()) return;
  // Without an answer, the new page would only say so, and take away what was typed.
  if ((await getAccount(async () => null)) !== "unreachable") refresh();
}

/** Signs out on this device only, even when Supabase doesn't answer. */
export async function signOut(): Promise<void> {
  if (!isAccountsOn()) return;
  try {
    await askSupabase(await changingVisitor(), (supabase) =>
      supabase.auth.signOut({ scope: "local" }),
    );
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
  } finally {
    await forgetSession();
  }
  refresh();
}

/** Removes the session from this device, and the invite that was kept with it. */
async function forgetSession(): Promise<void> {
  const store = await cookies();
  for (const { name } of store.getAll().filter(isSignInCookie)) {
    store.delete({ name, path: COOKIE_PATH });
  }
  await forgetInvite();
}
