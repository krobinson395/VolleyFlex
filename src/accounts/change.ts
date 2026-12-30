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
}

/**
 * Runs one of the database's functions for the account that a form or button was opened
 * for. That ID isn't trusted: it only stops a change when someone else has signed in
 * since, and the database finds the person from their session. `refusals` holds what to
 * answer to each way the function can refuse.
 *
 * This sets no cookies. If it did, Next.js would also send a new page, which could
 * replace the form and what was typed in it.
 */
export async function changeAs<Refused>(
  userId: unknown,
  name: string,
  args: object,
  refusals: ReadonlyMap<string, Refused>,
): Promise<{ data?: unknown; refused?: Refused | Problem }> {
  try {
    return await askSupabase(await currentVisitor(), async (supabase) => {
      const signedInId = await findUserId(supabase);
      if (!signedInId) return { refused: { problem: "signed out" } };
      if (signedInId !== userId) return { refused: { problem: "someone else" } };
      const { data, error, status } = await supabase.rpc(name, args);
      if (!error) return { data };
      const refused = refusals.get(error.message);
      if (refused) return { refused };
      // A session can outlast its account by up to an hour. Then the profile is gone too.
      if (error.message === "not_signed_in" || error.message === "no_profile") {
        return { refused: { problem: "signed out" } };
      }
      throw new UnreachableError(`${name} failed (status ${status})`);
    });
  } catch (error) {
    if (error instanceof UnreachableError) return { refused: { message: UNREACHABLE, isLost: true } };
    throw error;
  }
}
