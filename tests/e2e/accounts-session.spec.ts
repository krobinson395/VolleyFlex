// The cookies that keep someone signed in, and what the browser gets to see.
import { expect, type BrowserContext, type Page } from "@playwright/test";
import {
  adultField,
  expectProfile,
  expectSignedIn,
  expectSignedOut,
  expired,
  GOOGLE_NAME,
  googleButton,
  goToGoogle,
  nameField,
  newAccount,
  openAccount,
  openProfile,
  pressGoogle,
  PROFILE,
  putSession,
  readSession,
  returnFromGoogle,
  saveButton,
  sessionCookies,
  signOutButton,
  SOON,
  toProfile,
} from "./accounts";
import { withBreakableDatabase } from "./breaking";
import { heading, pageSource, test } from "./pickup";
import { accountsSettings, accountsSite } from "./sites";
import { invitePath, managePath, newTeam, teamPath } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite });

/** Checks every cookie about signing in, also those that are only there on the way to Google. */
async function expectSafeCookies(context: BrowserContext) {
  const cookies = await context.cookies();
  expect(cookies).not.toEqual([]);
  for (const { name, httpOnly, sameSite, path } of cookies) {
    expect({ name, httpOnly, sameSite, path }).toEqual({
      name,
      httpOnly: true,
      sameSite: "Lax",
      path: "/account",
    });
  }
}

test("ACC-1 QUAL-3 scripts and other sites can't use the session, also after it is renewed", async ({
  page,
  context,
}) => {
  const [google, account] = await Promise.all([goToGoogle(page), newAccount("Marlowe")]);
  await expectSafeCookies(context);
  const back = await context.newPage();
  await back.goto(await returnFromGoogle(google, account));
  await expectSignedIn(back, "Marlowe");
  await expectSafeCookies(context);
  expect(await back.evaluate(() => document.cookie)).toBe("");

  const first = await readSession(context);
  expect(first.user.id).toBe(account.id);
  await putSession(context, expired(first));
  const response = await openAccount(back);
  expect(response.headers()["cache-control"]).toContain("no-store");
  await expectSignedIn(back, "Marlowe");
  await expectSafeCookies(context);
  const renewed = await readSession(context);
  expect(renewed.refresh_token).not.toBe(first.refresh_token);
  expect(renewed.expires_at).toBeGreaterThan(Date.now() / 1000 + 60);

  // The renewed session works too, and isn't renewed again before it needs to be.
  await openAccount(back);
  await expectSignedIn(back, "Marlowe");
  expect((await readSession(context)).refresh_token).toBe(renewed.refresh_token);
});

test("ACC-1 TEAM-4 QUAL-3 the cookies for a session and an invite are only sent over https on a site that uses it", async ({
  newPerson,
}) => {
  // How Vercel tells the site which one the visitor used.
  const page = await newPerson({ extraHTTPHeaders: { "x-forwarded-proto": "https" } });
  const context = page.context();
  await putSession(context, expired((await newAccount("Marlowe")).session));
  await openAccount(page);
  await expectSignedIn(page, "Marlowe");
  const cookies = await sessionCookies(context);
  expect(cookies).not.toEqual([]);
  await context.clearCookies();
  await page.goto(invitePath("no-such-code"));
  await pressGoogle(page);
  cookies.push(...(await context.cookies()));
  expect(cookies.map(({ name }) => name)).toContain("team-invite");
  expect(cookies.filter(({ secure }) => !secure)).toEqual([]);
});

test("ACC-1 TEAM-4 QUAL-3 account pages are never cached or shown inside other sites", async ({
  page,
  context,
}) => {
  const check = async (path: string, status: number) => {
    const response = await context.request.get(path, { maxRedirects: 0 });
    const headers = response.headers();
    expect(Math.floor(response.status() / 100), path).toBe(status);
    expect.soft(headers["cache-control"], path).toContain("private");
    expect.soft(headers["cache-control"], path).toContain("no-store");
    expect.soft(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    // The address of an invite is all that someone needs to join.
    expect.soft(headers["referrer-policy"], path).toBe("no-referrer");
    expect.soft(headers["x-robots-tag"], path).toContain("noindex");
  };
  await check("/account", 2);
  await check(PROFILE, 2);
  await check("/account/callback?code=wrong-code", 3);
  const [starting, finished] = await Promise.all([newAccount(), newAccount("Marlowe")]);
  for (const { session } of [starting, finished]) {
    await putSession(context, session);
    await check("/account", 2);
    await check(PROFILE, 2);
  }
  const { id, code } = await newTeam(finished);
  for (const path of ["/account/teams/new", teamPath(id), managePath(id), invitePath(code)]) await check(path, 2);
  for (const path of [teamPath("%E0%A4%A"), managePath("%E0%A4%A"), invitePath("%E0%A4%A")]) {
    expect.soft((await context.request.get(path)).status(), path).toBe(404);
  }
  await openAccount(page);
  await expectSignedIn(page, "Marlowe");
});

test("QUAL-3 a forged or changed session counts as signed out", async ({ page, context }) => {
  const [aster, bramble] = await Promise.all([newAccount("Aster"), newAccount("Bramble")]);
  const { session } = aster;
  const [header, payload, signature] = session.access_token.split(".");
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  const asBramble = encode({ ...claims, sub: bramble.id, email: bramble.email });
  // Nothing here can be renewed, so only the access token counts.
  const withToken = (access_token: string) => ({
    ...session,
    access_token,
    refresh_token: "wrong-token",
    user: bramble.session.user,
  });

  for (const [what, cookie] of [
    ["someone else's ID", withToken(`${header}.${asBramble}.${signature}`)],
    ["no signature", withToken(`${encode({ alg: "none", typ: "JWT" })}.${asBramble}.`)],
    ["a changed signature", withToken(`${header}.${payload}.${"A".repeat(signature.length)}`)],
    ["no way to renew it", expired(withToken(session.access_token))],
    ["text that isn't a session", "base64-fen"],
    ["text that isn't encoded", "{fen"],
  ] as const) {
    await test.step(what, async () => {
      for (const open of [openAccount, openProfile]) {
        await putSession(context, cookie);
        await open(page);
        await expectSignedOut(page);
        await expect(page.locator("body")).not.toContainText(/Aster|Bramble/);
      }
    });
  }

  // The session also says who it is for outside the signed part, which proves nothing.
  await putSession(context, { ...session, user: bramble.session.user });
  await openProfile(page);
  await expectProfile(page, "Aster");
  await expect(page.locator("body")).not.toContainText("Bramble");
});

test("ACC-1 when Supabase is down, the page soon says so and the person stays signed in", async ({
  page,
  newPerson,
}, testInfo) => {
  // Each wait below is meant to last up to 5 seconds.
  test.slow();
  const other = await newPerson();
  const { session } = await newAccount("Marlowe");
  const isExplained = async (one: Page, site: string, path = "/account", title = "Dashboard") => {
    const cookies = await sessionCookies(one.context());
    await one.goto(site + path, SOON);
    await expect(one.getByText("We can't reach our database")).toBeVisible();
    await expect(heading(one, title)).toBeVisible();
    await expect(one).toHaveTitle(`${title} | VolleyFlex`);
    await expect(googleButton(one)).toHaveCount(0);
    await expect(signOutButton(one)).toBeVisible();
    await expect(toProfile(one)).toHaveCount(0);
    expect(await sessionCookies(one.context())).toEqual(cookies);
  };
  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink) => {
      // This one doesn't have to be renewed, so the first thing to fail can be the name.
      await putSession(other.context(), session);
      await openAccount(other, site);
      await expectSignedIn(other, "Marlowe");

      await putSession(page.context(), expired(session));
      setLink("sign-in is down");
      // Answers that say nothing about the session.
      const renewing = [401, 402, 429, 500, 520].map(async (status) => {
        const one = await newPerson();
        await putSession(one.context(), expired({ ...session, refresh_token: `answers-${status}` }));
        await test.step(`renewing is answered with ${status}`, () => isExplained(one, site));
      });
      await Promise.all([isExplained(page, site), ...renewing]);
      setLink("never answers");
      const profile = await other.context().newPage();
      await Promise.all([
        isExplained(page, site),
        isExplained(other, site),
        isExplained(profile, site, PROFILE, "Your account"),
      ]);

      setLink("up");
      for (const one of [page, other]) {
        await openAccount(one, site);
        await expectSignedIn(one, "Marlowe");
      }
    },
    accountsSettings,
  );
});

test("ACC-5 QUAL-4 no page or script holds a key, a session or an email address", async ({
  page,
  context,
}) => {
  const seen: string[] = [];
  const scripts = new Set<string>();
  page.on("request", (request) => {
    if (/\.js(\?|$)/.test(request.url())) scripts.add(request.url());
  });
  await openAccount(page);
  await expect(googleButton(page)).toBeVisible();
  seen.push(await pageSource(context, "/account"));

  const account = await newAccount();
  await putSession(context, account.session);
  await openAccount(page);
  seen.push(await pageSource(context, "/account"));
  await nameField(page).fill("Marlowe");
  await adultField(page).check();
  const [reply] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === "POST"),
    saveButton(page).click(),
  ]);
  if (reply.ok()) seen.push(await reply.text());
  await expectSignedIn(page, "Marlowe");
  seen.push(await pageSource(context, "/account"));
  // This page has scripts of its own.
  await openProfile(page);
  await expectProfile(page, "Marlowe");
  seen.push(await pageSource(context, PROFILE));
  expect(seen.at(-1)).toContain("Marlowe");

  expect(scripts.size).toBeGreaterThan(0);
  for (const url of scripts) seen.push(await (await context.request.get(url)).text());
  const all = seen.join("\n");
  const [cookie] = await sessionCookies(context);
  for (const [what, secret] of [
    ["the key", accountsSettings.SUPABASE_PUBLISHABLE_KEY],
    ["the access token", account.session.access_token],
    ["the refresh token", account.session.refresh_token],
    ["the cookie", cookie.value.slice(0, 200)],
    ["the email address", account.email],
    ["the name from Google", GOOGLE_NAME],
    ["the database's address", new URL(accountsSettings.SUPABASE_URL).host],
  ]) {
    // Not toContain, which would print everything.
    expect(all.includes(secret), what).toBe(false);
  }
  expect(all.match(/SUPABASE_\w+|gotrue\w*/i)?.[0], "Supabase's code").toBeUndefined();
});

test("ACC-1 signing out with an old session leaves no renewed one behind", async ({
  page,
  context,
}) => {
  const { session } = await newAccount("Marlowe");
  await putSession(context, session);
  await openProfile(page);
  await expectProfile(page, "Marlowe");
  await putSession(context, expired(session));
  await signOutButton(page).click();
  await expectSignedOut(page);
  expect(await sessionCookies(context)).toEqual([]);
  await page.reload();
  await expectSignedOut(page);
});
