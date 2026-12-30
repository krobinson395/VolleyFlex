import { NextResponse, type NextRequest } from "next/server";
import { renewSession } from "@/accounts/renew-session";
import { isAccountsOn } from "@/accounts/supabase";
import {
  DatabaseError,
  getSession,
  getSessionAsHost,
  isPickupOn,
} from "@/pickup/database";

export const config = { matcher: ["/pickup/:path*", "/privacy", "/account/:path*"] };

/**
 * Answers wrong and closed pickup links with a 404, and the privacy policy and account
 * pages too while they are off. The pages can't do that themselves, because Next.js has
 * already sent a 200 status when they run. Also renews the session of whoever opens an
 * account page or sends a form from it.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/account")) {
    if (!isAccountsOn() || !isWellFormed(pathname)) return notFound(request);
    // The callback starts a new session, and sets the cookies for it itself.
    return pathname === "/account/callback" ? NextResponse.next() : renewSession(request);
  }
  if (pathname === "/privacy") {
    return isPickupOn() ? NextResponse.next() : notFound(request);
  }
  // Forms are sent with POST, and explain a closed session themselves.
  const isPageView = request.method === "GET" || request.method === "HEAD";
  if (isPickupOn() && (!isPageView || (await isOpen(pathname)))) {
    return NextResponse.next();
  }
  return NextResponse.rewrite(new URL("/pickup/unavailable", request.url));
}

/** Next.js answers with a 500 for an address that it can't decode, such as one with "%E0". */
function isWellFormed(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

/** There is no such page, so this looks like any other wrong address. */
const notFound = (request: NextRequest) =>
  NextResponse.rewrite(new URL("/not-found", request.url));

async function isOpen(pathname: string): Promise<boolean> {
  const [first, second] = pathname.split("/").slice(2);
  try {
    const session =
      second === undefined
        ? await getSession(first)
        : first === "host" && (await getSessionAsHost(second));
    return Boolean(session);
  } catch (error) {
    // The page says that the database can't be reached. The link may be fine.
    if (error instanceof DatabaseError) return true;
    throw error;
  }
}
