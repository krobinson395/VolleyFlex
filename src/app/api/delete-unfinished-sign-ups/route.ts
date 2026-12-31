import { connection } from "next/server";
import { askSupabase, isAccountsOn, UnreachableError } from "@/accounts/supabase";

/**
 * Called by the daily job in vercel.json. It needs no secret, because it only deletes
 * what is due.
 */
export async function GET() {
  // Without this, Next.js could run it once when it builds the site, and keep the
  // answer from then.
  await connection();
  return new Response(null, {
    status: await run(),
    headers: { "Cache-Control": "no-store" },
  });
}

async function run(): Promise<number> {
  if (!isAccountsOn()) return 404;
  try {
    // As a visitor who isn't signed in.
    await askSupabase({ headers: new Headers(), getAll: () => [] }, async (supabase) => {
      const { error, status } = await supabase.rpc("delete_unfinished_sign_ups");
      if (error) {
        throw new UnreachableError(`delete_unfinished_sign_ups failed (status ${status})`);
      }
    });
    return 204;
  } catch (error) {
    // It has been logged already.
    if (error instanceof UnreachableError) return 500;
    throw error;
  }
}
