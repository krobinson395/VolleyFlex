import { connection } from "next/server";
import { DatabaseError, deleteClosedSessions, isPickupOn } from "@/pickup/database";

/**
 * Called by the daily jobs in vercel.json. It needs no secret, because it only
 * deletes what nobody can open anymore.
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
  if (!isPickupOn()) return 404;
  try {
    await deleteClosedSessions();
    return 204;
  } catch (error) {
    // It has been logged already.
    if (error instanceof DatabaseError) return 500;
    throw error;
  }
}
