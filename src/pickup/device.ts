import "server-only";
import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";

/**
 * The secret that lets one device change its own entry. Each session has its own
 * cookie and token, so a device's sessions can't be linked to each other.
 */

const cookieName = (joinCode: string) => `pickup-${joinCode}`;

/** `null` when the browser sent no token, or one that has been tampered with. */
export async function readDeviceToken(joinCode: string): Promise<string | null> {
  const token = (await cookies()).get(cookieName(joinCode))?.value;
  return token && /^[\w-]{32,100}$/.test(token) ? token : null;
}

/** Puts a new token in the reply. It can only be used once it is sent back. */
export async function giveDeviceToken(joinCode: string, closesAt: string) {
  const token = randomBytes(32).toString("base64url");
  const protocol = (await headers()).get("x-forwarded-proto");
  (await cookies()).set(cookieName(joinCode), token, {
    // Only sent to this session's page.
    path: `/pickup/${joinCode}`,
    expires: new Date(closesAt),
    httpOnly: true,
    sameSite: "lax",
    // Everywhere except plain http, which is only used for local testing.
    secure: protocol !== "http",
  });
}
