import { notFound, redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { finishSignIn } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";

/**
 * Where Supabase sends people back to after Google. It always goes on to /account, and
 * never to an address from the link.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const outcome = await finishSignIn(code);
  redirect(outcome === "signed in" ? "/account" : `/account?problem=${outcome}`);
}
