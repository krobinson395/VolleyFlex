"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { nameError } from "@/pickup/entry";
import { UNREACHABLE } from "./messages";
import { changingVisitor, currentVisitor } from "./session";
import {
  askSupabase,
  COOKIE_PATH,
  findUserId,
  isAccountsOn,
  isSignInCookie,
  UnreachableError,
} from "./supabase";

// Anyone can call these directly with any arguments, so each argument is
// `unknown` until it has been checked.

/** Empty when it worked. `message` is about the whole form. */
export interface ProfileResult {
  message?: string;
  errors?: { displayName?: string; isAdult?: string };
  /** Why the form can't be saved from this page as it is. */
  problem?: "signed out" | "someone else";
}

const ACCOUNTS_OFF = "Accounts aren't available yet.";
const NOT_ADULT = "Tick this box to confirm you're 18 or older.";

/** What the database answers. */
const REFUSALS = new Map<string, ProfileResult>([
  ["not_signed_in", { problem: "signed out" }],
  ["not_adult", { errors: { isAdult: NOT_ADULT } }],
  // Only if the check in this file ever differs from the database's.
  ["invalid_name", { errors: { displayName: "Choose a different name." } }],
]);

/** Gives back the address to send the browser to, which leads to Google. */
export async function startSignIn(): Promise<{ address?: string; message?: string }> {
  if (!isAccountsOn()) return { message: ACCOUNTS_OFF };
  const visitor = await changingVisitor();
  // Supabase only sends people back to addresses on its own list.
  const site = `${visitor.headers.get("x-forwarded-proto")}://${visitor.headers.get("host")}`;
  try {
    const { data } = await askSupabase(visitor, (supabase) =>
      supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${site}/account/callback`,
          // Phones and computers are shared, so people always choose their account.
          queryParams: { prompt: "select_account" },
        },
      }),
    );
    if (data.url) return { address: data.url };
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

  let result: ProfileResult;
  try {
    result = await askSupabase(await currentVisitor(), async (supabase) => {
      const signedInId = await findUserId(supabase);
      if (!signedInId) return { problem: "signed out" };
      if (signedInId !== userId) return { problem: "someone else" };
      const { error, status } = await supabase.rpc("save_my_profile", {
        p_display_name: displayName,
        p_is_adult: isAdult,
      });
      if (!error) return {};
      const refusal = REFUSALS.get(error.message);
      if (refusal) return refusal;
      throw new UnreachableError(`save_my_profile failed (status ${status})`);
    });
  } catch (error) {
    if (error instanceof UnreachableError) return { message: UNREACHABLE };
    throw error;
  }
  // Only when it worked, or when the form has to ask about age after all. Otherwise a new
  // page could replace the form and what was typed in it.
  if (Object.keys(result).length === 0 || result.errors?.isAdult) refresh();
  return result;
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
    const store = await cookies();
    for (const { name } of store.getAll().filter(isSignInCookie)) {
      store.delete({ name, path: COOKIE_PATH });
    }
  }
  refresh();
}
