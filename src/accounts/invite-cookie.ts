import "server-only";
import { cookies, headers } from "next/headers";
import { isCode } from "./session";
import { COOKIE_PATH, cookieOptions } from "./supabase";

/**
 * Keeps an invite for an hour while someone signs in with Google, because Google always
 * sends people back to /account. Anyone can change their own cookie, so what is in it is
 * no more trusted than the address of an invite.
 */
const NAME = "team-invite";

/** The code of the invite, or `null` without one. */
export async function readKeptInvite(): Promise<string | null> {
  // Just after it was removed, it is still here, but empty.
  const code = (await cookies()).get(NAME)?.value;
  return isCode(code) ? code : null;
}

export async function keepInvite(code: string): Promise<void> {
  const options = { ...cookieOptions(await headers()), maxAge: 60 * 60 };
  (await cookies()).set(NAME, code, options);
}

/** Next.js only sends a new page if there was a cookie to remove. */
export async function forgetInvite(): Promise<void> {
  const store = await cookies();
  if (store.has(NAME)) store.delete({ name: NAME, path: COOKIE_PATH });
}
