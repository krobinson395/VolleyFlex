// Shared steps for the browser tests of accounts. See docs/design/accounts.md.
import { randomUUID } from "node:crypto";
import { combineChunks, createChunks, stringFromBase64URL, stringToBase64URL } from "@supabase/ssr";
import { expect, type BrowserContext, type Page, type Request } from "@playwright/test";
import { button, field, main, runAsOwner } from "./pickup";
import { accountsSettings, accountsSite, databaseUrl } from "./sites";

export const NOT_SIGNED_IN = "You're not signed in. Please try again.";

/** Longer than the 5 seconds that the site waits for Supabase, but shorter than twice that. */
export const SOON = { timeout: 9000 };

/** What Supabase gives for a sign-in, which @supabase/ssr keeps in the cookies. */
type AccountSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; email: string };
};

export type Account = {
  id: string;
  email: string;
  password: string;
  displayName: string | null;
  session: AccountSession;
};

export async function callSupabase(path: string, body: object, session?: AccountSession) {
  const response = await fetch(databaseUrl + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: accountsSettings.SUPABASE_PUBLISHABLE_KEY,
      ...(session && { authorization: `Bearer ${session.access_token}` }),
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  expect(response.ok, `${path} answered ${text}`).toBe(true);
  return text ? JSON.parse(text) : null;
}

/** The name that Google would send. It must not turn up anywhere. */
export const GOOGLE_NAME = "Google Marigold";

/** Makes a user, signed in on one device. With a display name, signing up is finished. */
export async function newAccount(displayName: string | null = null): Promise<Account> {
  const email = `${randomUUID()}@example.com`;
  const password = randomUUID();
  const picture = `https://pictures.example/${"p".repeat(200)}`;
  const data = { full_name: GOOGLE_NAME, name: GOOGLE_NAME, avatar_url: picture, picture };
  const session = await callSupabase("/auth/v1/signup", { email, password, data });
  if (displayName) {
    const profile = { p_display_name: displayName, p_is_adult: true };
    await callSupabase("/rest/v1/rpc/save_my_profile", profile, session);
  }
  return { id: session.user.id, email, password, displayName, session };
}

/** Signs the same user in again, as on another device. */
export const signInAgain = ({ email, password }: Account): Promise<AccountSession> =>
  callSupabase("/auth/v1/token?grant_type=password", { email, password });

/** The name that is stored for an account, or nothing. */
export const storedName = ({ id }: Account) =>
  runAsOwner(`select display_name from public.profiles where user_id = '${id}'`);

// Supabase names the cookie after the first part of the database's address.
const COOKIE = "sb-127-auth-token";

/** Makes Supabase's code renew a session, as it would after an hour. */
export const expired = (session: AccountSession): AccountSession => ({
  ...session,
  expires_at: Math.floor(Date.now() / 1000) - 60,
});

/** Puts a session, or anything else, in the browser's cookies the way @supabase/ssr does. */
export async function putSession(context: BrowserContext, session: AccountSession | string) {
  const value =
    typeof session === "string" ? session : `base64-${stringToBase64URL(JSON.stringify(session))}`;
  await context.clearCookies({ name: /^sb-/ });
  await context.addCookies(
    createChunks(COOKIE, value).map((chunk) => ({
      ...chunk,
      domain: "localhost",
      path: "/account",
      httpOnly: true,
      sameSite: "Lax" as const,
    })),
  );
}

/** The cookies that hold the session. A long session is split over several. */
export async function sessionCookies(context: BrowserContext) {
  const cookies = await context.cookies();
  return cookies
    .filter(({ name }) => name === COOKIE || name.startsWith(`${COOKIE}.`))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function readSession(context: BrowserContext): Promise<AccountSession> {
  const cookies = await sessionCookies(context);
  const value = await combineChunks(
    COOKIE,
    (name) => cookies.find((cookie) => cookie.name === name)?.value,
  );
  expect(value, "a session in the cookies").toMatch(/^base64-/);
  return JSON.parse(stringFromBase64URL(value!.slice("base64-".length)));
}

/** What leads to /account, on the home page and on every other account page. */
export const toDashboard = (page: Page) =>
  main(page).getByRole("link", { name: "Dashboard", exact: true }).or(button(page, "Dashboard"));
/** The small link at the bottom of the dashboard. */
export const toProfile = (page: Page) =>
  main(page).getByRole("link", { name: "Your account", exact: true });
export const PROFILE = "/account/profile";
export const googleButton = (page: Page) => button(page, "Sign in with Google");
export const signOutButton = (page: Page) => button(page, "Sign out");
export const nameField = (page: Page) => page.getByRole("textbox");
export const adultField = (page: Page) => field(page, "I'm 18 or older");

/** The button that sends the form with the name, whatever it says. */
export const saveButton = (page: Page) =>
  page.locator("form").filter({ has: nameField(page) }).locator("button:not([type=button])");

export async function openAccount(page: Page, site = accountsSite) {
  const response = await page.goto(`${site}/account`);
  expect(response?.status(), "/account").toBe(200);
  return response!;
}

/** Opens "Your account", which has the name, "Sign out" and "Delete account". */
export async function openProfile(page: Page, site = accountsSite) {
  const response = await page.goto(site + PROFILE);
  expect(response?.status(), PROFILE).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your account");
}

/** Follows the link on the dashboard. It may do nothing for half a second after a form closes. */
export async function goToProfile(page: Page, way: "click" | "Enter" = "click") {
  const soon = { timeout: 1000 };
  await expect(async () => {
    if (new URL(page.url()).pathname === "/account") {
      await (way === "Enter" ? toProfile(page).press("Enter", soon) : toProfile(page).click(soon));
    }
    await expect(page).toHaveURL(/\/account\/profile$/, soon);
  }).toPass();
}

/** Checks the dashboard, or "Your account", for someone who isn't signed in. */
export async function expectSignedOut(page: Page) {
  await expect(googleButton(page)).toBeVisible();
  await expect(signOutButton(page)).toHaveCount(0);
  await expect(toProfile(page)).toHaveCount(0);
  await expect(nameField(page)).toHaveCount(0);
}

/** Checks "Your account" for someone who is signed in. */
export async function expectProfile(page: Page, displayName: string) {
  await expect(signOutButton(page)).toBeVisible();
  await expect(page.locator("main:visible")).toContainText(displayName);
  await expect(googleButton(page)).toHaveCount(0);
}

/**
 * Checks the dashboard for someone who is signed in. It doesn't say who they are, so this
 * looks at "Your account" in another tab.
 */
export async function expectSignedIn(page: Page, displayName: string) {
  await expect(toProfile(page)).toBeVisible();
  await expect(googleButton(page)).toHaveCount(0);
  const tab = await page.context().newPage();
  await openProfile(tab, new URL(page.url()).origin);
  await expectProfile(tab, displayName);
  await tab.close();
}

/** Shows the form for changing the name. It may be there already, or behind a button. */
export async function startChangingName(page: Page) {
  const change = page.getByRole("button", { name: /change/i });
  await expect(nameField(page).or(change).first()).toBeVisible();
  if (!(await nameField(page).isVisible())) await change.click();
  await expect(nameField(page)).toBeVisible();
}

/** Finishes signing up on the dashboard, or changes the name on "Your account". */
export async function saveName(page: Page, displayName: string) {
  await nameField(page).fill(displayName);
  const isNew = await adultField(page).isVisible();
  if (isNew) await adultField(page).check();
  await saveButton(page).click();
  await (isNew ? expectSignedIn : expectProfile)(page, displayName);
}

/** Signs out on "Your account", or below the form for signing up. The button does nothing for half a second after the name form closes. */
export async function signOut(page: Page, way: "click" | "tap" | "Enter" = "click") {
  const signOut = signOutButton(page);
  const soon = { timeout: 1000 };
  await expect(async () => {
    if (await signOut.isVisible()) {
      await (way === "Enter" ? signOut.press("Enter", soon) : signOut[way](soon));
    }
    await expect(googleButton(page)).toBeVisible(soon);
  }).toPass();
  await expectSignedOut(page);
}

/**
 * Waits until the browser asks for a page of Google's, which it can't reach (see
 * playwright.config.ts). Run this before pressing the button.
 */
export async function askedGoogle(context: BrowserContext): Promise<Request> {
  const request = await context.waitForEvent("request", (one) =>
    /(^|\.)google\.com$/.test(new URL(one.url()).hostname),
  );
  expect(await request.response(), "an answer from Google").toBeNull();
  return request;
}

/** Presses the button. Gives back the address at Google that it leads to. */
export async function pressGoogle(page: Page): Promise<URL> {
  const [request] = await Promise.all([
    askedGoogle(page.context()),
    googleButton(page).click(),
  ]);
  return new URL(request.url());
}

export async function goToGoogle(page: Page): Promise<URL> {
  await openAccount(page);
  return pressGoogle(page);
}

/** Supabase calls each attempt to sign in a flow. Google gets its ID, to send back. */
export function flowIdOf(google: URL) {
  const id = google.searchParams.get("state")!;
  expect(id, "a sign-in with PKCE has a stored flow").toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/);
  return id;
}

/**
 * Does what Supabase does when Google says who someone is. Gives back the link that
 * Supabase would then send the browser to.
 */
export async function returnFromGoogle(google: URL, account: Account) {
  const answer = await runAsOwner(
    `update auth.flow_state set user_id = '${account.id}', auth_code_issued_at = now()
     where id = '${flowIdOf(google)}' returning auth_code`,
  );
  const [code] = answer.split(/\s/);
  expect(code).toMatch(/^[\w-]{20,}$/);
  return `${accountsSite}/account/callback?code=${code}`;
}
