import "server-only";
import { UNREACHABLE } from "./messages";
import { currentVisitor } from "./session";
import { askSupabase, findUserId, UnreachableError } from "./supabase";

/** Why a form or button didn't work, apart from mistakes in what was typed. */
export interface Problem {
  message?: string;
  /** Why it can't be sent from this page as it is. */
  problem?: "signed out" | "someone else";
  /** Whether the answer got lost, so that nobody can know whether it worked. */
  isLost?: boolean;
  /** Whether the page still shows how things were before something else changed them. */
  isOutdated?: boolean;
}

/** What to read just before a change, in case it shouldn't happen anymore. */
export interface Check<Refused> {
  name: string;
  args: object;
  /** Gives back why it shouldn't, or nothing. */
  refuse: (now: unknown) => Refused | undefined;
}

interface Outcome<Refused> {
  data?: unknown;
  refused?: Refused | Problem;
  /** What the database adds to some refusals. */
  details?: string;
}

/**
 * Runs one of the database's functions for the account that a form or button was opened
 * for. That ID isn't trusted: it only stops a change when someone else has signed in
 * since, and the database finds the person from their session. `refusals` holds what to
 * answer to each way the function can refuse. A `check` shares its time limit.
 *
 * This sets no cookies. If it did, Next.js would also send a new page, which could
 * replace the form and what was typed in it.
 */
export async function changeAs<Refused>(
  userId: unknown,
  name: string,
  args: object,
  refusals: ReadonlyMap<string, Refused>,
  check?: Check<Refused>,
): Promise<Outcome<Refused>> {
  try {
    return await askSupabase(await currentVisitor(), async (supabase) => {
      const signedInId = await findUserId(supabase);
      if (!signedInId) return { refused: { problem: "signed out" } };
      if (signedInId !== userId) return { refused: { problem: "someone else" } };
      const run = async (name: string, args: object): Promise<Outcome<Refused>> => {
        const { data, error, status } = await supabase.rpc(name, args);
        if (!error) return { data };
        const refused = refusals.get(error.message);
        if (refused) return { refused, details: error.details };
        // A session can outlast its account by up to an hour. Then the profile is gone too.
        if (error.message === "not_signed_in" || error.message === "no_profile") {
          return { refused: { problem: "signed out" } };
        }
        throw new UnreachableError(`${name} failed (status ${status})`);
      };
      if (check) {
        const { data, refused = check.refuse(data) } = await run(check.name, check.args);
        if (refused) return { refused };
      }
      return run(name, args);
    });
  } catch (error) {
    if (error instanceof UnreachableError) return { refused: { message: UNREACHABLE, isLost: true } };
    throw error;
  }
}
