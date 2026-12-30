import "server-only";
import { createServerClient, type GetAllCookies, type SetAllCookies } from "@supabase/ssr";
import { isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The only place that makes a client for Supabase. See "The session" in
 * docs/design/accounts.md.
 */

/** Accounts are off unless every setting is there. An empty one counts as missing. */
export const isAccountsOn = () =>
  process.env.ACCOUNTS_ON === "true" &&
  Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);

/**
 * Supabase didn't answer in time, or its answer says nothing. The message is logged, so
 * it can't hold tokens, codes, names or email addresses.
 */
export class UnreachableError extends Error {
  name = "UnreachableError";
}

/** Browsers only send the session's cookies to addresses that start with this. */
export const COOKIE_PATH = "/account";

/** Whether a cookie is about signing in. Supabase's code decides what they are called. */
export const isSignInCookie = ({ name }: { name: string }) => name.startsWith("sb-");

/** In milliseconds, for everything that is asked of Supabase to answer one request. */
export const TIME_LIMIT = 5000;

/** How the proxy tells the page or form how much of the time limit is left. */
export const TIME_LEFT_HEADER = "x-accounts-time-left";

/** For every cookie of an account page. Scripts can't read it, and other sites can't use it. */
export const cookieOptions = (headers: Pick<Headers, "get">) => ({
  path: COOKIE_PATH,
  httpOnly: true,
  sameSite: "lax" as const,
  // Everywhere except plain http, which is only used for local testing.
  secure: headers.get("x-forwarded-proto") !== "http",
});

/** The request that someone sent, and where to put the cookies for the reply. */
export interface Visitor {
  headers: Pick<Headers, "get">;
  getAll: GetAllCookies;
  /** Missing where the proxy has already renewed the session. */
  setAll?: SetAllCookies;
}

/**
 * Runs `ask` with a new client for this visitor. Throws an `UnreachableError` when
 * that takes too long, because Supabase's own code would keep trying for much longer.
 */
export async function askSupabase<T>(
  visitor: Visitor,
  ask: (supabase: SupabaseClient) => Promise<T>,
): Promise<T> {
  // Visitors can send this header too, but not to get more time.
  const timeLeft = Math.min(TIME_LIMIT, Number(visitor.headers.get(TIME_LEFT_HEADER) ?? TIME_LIMIT));
  if (!(timeLeft > 0)) throw new UnreachableError("Supabase didn't answer the proxy");

  const end = new AbortController();
  const supabase = createServerClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    {
      cookieOptions: cookieOptions(visitor.headers),
      cookies: {
        getAll: visitor.getAll,
        // After the end, the reply is on its way without them.
        setAll: (cookies, headers) =>
          end.signal.aborted ? undefined : visitor.setAll?.(cookies, headers),
      },
      global: {
        fetch: async (input, init) => {
          const response = await fetch(input, {
            ...init,
            cache: "no-store",
            signal: end.signal,
          });
          // A wrong key, a used-up plan, too many requests, or something broken. Supabase's code would
          // take some of these to mean that the session is over, and sign the person out.
          // For a session or token that is wrong, Supabase answers 400 or 403.
          const { status } = response;
          if (status === 401 || status === 402 || status === 429 || status >= 500) {
            throw new Error(`Supabase answered ${status}`);
          }
          return response;
        },
      },
    },
  );
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new UnreachableError("Supabase took too long")),
      timeLeft,
    );
  });
  try {
    return await Promise.race([ask(supabase), tooLate]);
  } catch (error) {
    if (error instanceof UnreachableError) console.error(`Accounts: ${error.message}`);
    throw error;
  } finally {
    clearTimeout(timer);
    // Supabase's code can still be trying, or loading the session on its own.
    end.abort();
  }
}

/** Tells an answer from no answer. Supabase's code gives back both as an error. */
export function throwIfUnreachable(error: unknown) {
  if (isAuthRetryableFetchError(error)) throw new UnreachableError("signing in failed");
}

/**
 * The account's ID, or `null` when nobody is signed in. Checks the session's signature,
 * and renews the session first if it is old.
 */
export async function findUserId(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase.auth.getClaims();
  throwIfUnreachable(error);
  return data?.claims.sub ?? null;
}
