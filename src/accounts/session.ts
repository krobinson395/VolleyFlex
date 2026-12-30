import "server-only";
import { cookies, headers } from "next/headers";
import {
  askSupabase,
  findUserId,
  isSignInCookie,
  throwIfUnreachable,
  UnreachableError,
  type Visitor,
} from "./supabase";

/** Whoever sent this request, when the proxy has already renewed their session. */
export async function currentVisitor(): Promise<Visitor> {
  const store = await cookies();
  return { headers: await headers(), getAll: () => store.getAll() };
}

/** The same, for server actions and route handlers that sign someone in or out. */
export async function changingVisitor(): Promise<Visitor> {
  const store = await cookies();
  return {
    ...(await currentVisitor()),
    setAll(newCookies) {
      for (const { name, value, options } of newCookies) store.set(name, value, options);
    },
  };
}

export interface Account {
  userId: string;
  /** `null` until they have finished signing up. */
  displayName: string | null;
}

/** For pages. `null` when nobody is signed in. */
export async function getAccount(): Promise<Account | null> {
  const visitor = await currentVisitor();
  // Just after signing out, there can be no time left to ask Supabase anything. The
  // cookies that were just removed are still here, but empty.
  const store = await cookies();
  if (!store.getAll().some((cookie) => isSignInCookie(cookie) && cookie.value)) return null;
  return askSupabase(visitor, async (supabase) => {
    const userId = await findUserId(supabase);
    if (!userId) return null;
    const { data, error, status } = await supabase.rpc("get_my_profile");
    if (error) throw new UnreachableError(`get_my_profile failed (status ${status})`);
    return { userId, displayName: data as string | null };
  });
}

/**
 * Exchanges the code that someone came back from Google with for a session. They can
 * also be signed in already, for example after pressing Back.
 */
export async function finishSignIn(
  code: string | null,
): Promise<"signed in" | "failed" | "unreachable"> {
  try {
    return await askSupabase(await changingVisitor(), async (supabase) => {
      if (code && /^[\w-]{1,100}$/.test(code)) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        throwIfUnreachable(error);
        if (!error) return "signed in";
      }
      return (await findUserId(supabase)) ? "signed in" : "failed";
    });
  } catch (error) {
    if (error instanceof UnreachableError) return "unreachable";
    throw error;
  }
}
