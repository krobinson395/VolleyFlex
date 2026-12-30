import { NextResponse, type NextRequest } from "next/server";
import {
  DatabaseError,
  getSession,
  getSessionAsHost,
  isPickupOn,
} from "@/pickup/database";

export const config = { matcher: ["/pickup/:path*", "/privacy"] };

/**
 * Answers wrong and closed pickup links with a 404, and the privacy policy too while
 * pickup is off. The pages can't do that themselves, because Next.js has already sent
 * a 200 status when they run.
 */
export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/privacy") {
    if (isPickupOn()) return NextResponse.next();
    // There is no such page, so this looks like any other wrong address.
    return NextResponse.rewrite(new URL("/not-found", request.url));
  }
  // Forms are sent with POST, and explain a closed session themselves.
  const isPageView = request.method === "GET" || request.method === "HEAD";
  if (isPickupOn() && (!isPageView || (await isOpen(request.nextUrl.pathname)))) {
    return NextResponse.next();
  }
  return NextResponse.rewrite(new URL("/pickup/unavailable", request.url));
}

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
