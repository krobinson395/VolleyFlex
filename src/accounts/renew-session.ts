import "server-only";
import { serializeCookieHeader, type SetAllCookies } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  askSupabase,
  findUserId,
  TIME_LEFT_HEADER,
  TIME_LIMIT,
  UnreachableError,
} from "./supabase";

/**
 * Renews the session if needed, both in the browser and for the page or form that this
 * request is for. A page can't set cookies. A form can, but then Next.js also sends a
 * new page, which could replace the form and what was typed in it. For proxy.ts.
 */
export async function renewSession(request: NextRequest): Promise<NextResponse> {
  // Supabase's code can set cookies several times, and only gives the headers once.
  const cookies: Parameters<SetAllCookies>[0] = [];
  const headers: Record<string, string> = {};
  const start = performance.now();
  let timeLeft: number;
  request.headers.delete(TIME_LEFT_HEADER);
  try {
    await askSupabase(
      {
        headers: request.headers,
        getAll: () => request.cookies.getAll(),
        setAll(newCookies, newHeaders) {
          cookies.push(...newCookies);
          Object.assign(headers, newHeaders);
        },
      },
      findUserId,
    );
    timeLeft = TIME_LIMIT - (performance.now() - start);
  } catch (error) {
    if (!(error instanceof UnreachableError)) throw error;
    timeLeft = 0;
  }

  request.headers.set(TIME_LEFT_HEADER, String(timeLeft));
  for (const { name, value } of cookies) request.cookies.set(name, value);
  const response = NextResponse.next({ request });
  for (const { name, value, options } of cookies) {
    // Not `response.cookies`. After that, Next.js would also send a new page in reply to
    // a form, and send the cookies a second time without a `maxAge` of 0.
    response.headers.append("Set-Cookie", serializeCookieHeader(name, value, options));
  }
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}
