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

export interface Account<More> {
  userId: string;
  /** `null` until they have finished signing up. */
  displayName: string | null;
  more: More;
}

/**
 * Asks one of the database's functions, as the person who is signed in. `null` also when
 * it is only for people who have finished signing up, and this person hasn't.
 */
export type Read = <T>(name: string, args?: object) => Promise<T | null>;

/**
 * For pages. `null` when nobody is signed in, or their account is gone. `readMore` asks for
 * the rest of what the page needs, at the same time as the name, because all of it shares
 * one time limit.
 */
export async function getAccount<More>(
  readMore: (read: Read) => Promise<More>,
): Promise<Account<More> | null | "unreachable"> {
  const visitor = await currentVisitor();
  // Just after signing out, there can be no time left to ask Supabase anything. The
  // cookies that were just removed are still here, but empty.
  const store = await cookies();
  if (!store.getAll().some((cookie) => isSignInCookie(cookie) && cookie.value)) return null;
  try {
    return await askSupabase(visitor, async (supabase) => {
      const userId = await findUserId(supabase);
      if (!userId) return null;
      // A session can outlast its account by up to an hour.
      let isGone = false;
      const read: Read = async (name, args) => {
        const { data, error, status } = await supabase.rpc(name, args);
        if (error?.message === "not_signed_in") isGone = true;
        else if (error && error.message !== "no_profile") {
          throw new UnreachableError(`${name} failed (status ${status})`);
        }
        return data;
      };
      const [displayName, more] = await Promise.all([
        read<string>("get_my_profile"),
        readMore(read),
      ]);
      return isGone ? null : { userId, displayName, more };
    });
  } catch (error) {
    if (error instanceof UnreachableError) return "unreachable";
    throw error;
  }
}

/** The site's own address, as this request had it. */
export const siteOf = (headers: Visitor["headers"]) =>
  `${headers.get("x-forwarded-proto")}://${headers.get("host")}`;

/** Whether this can be a code from an address or a cookie. Those can hold anything. */
export const isCode = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,100}$/.test(value);

/**
 * Exchanges the code that someone came back from Google with for a session. They can
 * also be signed in already, for example after pressing Back.
 */
export async function finishSignIn(
  code: string | null,
): Promise<"signed in" | "failed" | "unreachable"> {
  try {
    return await askSupabase(await changingVisitor(), async (supabase) => {
      if (isCode(code)) {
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
