// Accounts stay off until the owner has approved the terms and the privacy policy.
import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { googleButton, newAccount, openAccount, PROFILE, storedName } from "./accounts";
import { withSite } from "./breaking";
import { button, field, heading, test } from "./pickup";
import { accountsSettings, accountsSite, pickupSite } from "./sites";
import { askToDeleteAccount, openAs, sendTeam, storedTeams } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

async function expectOff(page: Page, site: string) {
  await page.goto(`${site}/no-such-page`);
  const missing = await page.locator("body").innerText();
  for (const path of [
    "/account",
    "/account/profile",
    "/account/callback",
    "/account/callback?code=wrong-code",
    "/account/teams/new",
    `/account/teams/${crypto.randomUUID()}`,
    `/account/teams/${crypto.randomUUID()}/manage`,
    `/account/teams/${crypto.randomUUID()}/games/new`,
    `/account/teams/${crypto.randomUUID()}/games/${crypto.randomUUID()}`,
    "/account/join/no-such-code",
  ]) {
    const response = await page.goto(site + path);
    expect(response?.status(), path).toBe(404);
    expect(new URL(page.url()).pathname, path).toBe(path.split("?")[0]);
    expect(await page.locator("body").innerText(), path).toBe(missing);
  }
  const job = await page.request.get(`${site}/api/delete-unfinished-sign-ups`);
  expect(job.status(), "the daily job's address").toBe(404);
  expect(job.headers()["cache-control"]).toContain("no-store");
  await page.goto(site);
  await expect(heading(page, "VolleyFlex")).toBeVisible();
  await expect(page.locator('a[href*="/account"], a[href*="/auth"]')).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/sign in|account|dashboard/i);
}

/** Presses a button, but only keeps what it sends. Gives back a way to send that. */
async function copyForm(page: Page, button: Locator) {
  await page.route(page.url(), (route) => route.abort());
  const [form] = await Promise.all([
    page.waitForRequest((one) => one.method() === "POST"),
    button.click(),
  ]);
  const headers = await form.allHeaders();
  return (site: string, path: string) =>
    page.request.post(site + path, {
      headers: { ...headers, origin: site, host: new URL(site).host },
      data: form.postDataBuffer()!,
    });
}

test("ACC-1 with accounts off, their pages are like any page that doesn't exist", async ({ page }) => {
  await expectOff(page, pickupSite);
  await expect(button(page, "Start a pickup session")).toBeVisible();
});

test("ACC-1 TEAM-1 with accounts off, sending what the buttons send does nothing", async ({
  page,
  request,
}) => {
  await openAccount(page);
  const sent = page.waitForRequest(
    (one) => one.method() === "POST" || (one.isNavigationRequest() && !one.url().endsWith("/account")),
  );
  await googleButton(page).click();
  const copy = await sent;
  const { pathname } = new URL(copy.url());
  const send = (to: APIRequestContext, site: string, path: string) =>
    to.fetch(site + path, {
      method: copy.method(),
      headers: { ...copy.headers(), origin: site, referer: `${site}/` },
      data: copy.postDataBuffer() ?? undefined,
      maxRedirects: 0,
    });
  const answerOf = async (site: string, path: string) => {
    const response = await send(request, site, path);
    return JSON.stringify(response.headers()) + (await response.text());
  };
  // It does start signing in where accounts are on.
  expect(await answerOf(accountsSite, pathname)).toContain("/auth/v1/authorize");
  for (const path of [pathname, "/"]) {
    const answer = await answerOf(pickupSite, path);
    expect(answer, path).not.toContain("/auth/v1/authorize");
    expect(answer, path).not.toMatch(/set-cookie/i);
  }

  // The same for something that only works with a session.
  const juniper = await newAccount("Juniper");
  const creating = await page.context().newPage();
  await openAs(creating, juniper, `${accountsSite}/account/teams/new`);
  await field(creating, "Team name").fill("Falcons");
  await field(creating, "Time zone").selectOption("America/Denver");
  const createTeam = await copyForm(creating, sendTeam(creating));
  for (const path of ["/account/teams/new", "/"]) await createTeam(pickupSite, path);
  expect(await storedTeams(juniper)).toBe("");
  // It does create a team where accounts are on.
  await createTeam(accountsSite, "/account/teams/new");
  expect(await storedTeams(juniper)).toContain("Falcons");
});

test("ACC-1 ACC-4 accounts stay off when a setting is missing or isn't exactly true", async ({
  page,
  newPerson,
}, testInfo) => {
  const port = 3400 + testInfo.parallelIndex * 3;
  const juniper = await newAccount("Juniper");
  await openAs(page, juniper, accountsSite + PROFILE);
  const deleteAccount = await copyForm(page, await askToDeleteAccount(page));
  await Promise.all(
    [
      { ...accountsSettings, ACCOUNTS_ON: "false" },
      { ...accountsSettings, SUPABASE_PUBLISHABLE_KEY: "" },
      { ...accountsSettings, SUPABASE_URL: "" },
    ].map((settings, index) =>
      withSite(port + index, settings, async (site) => {
        const page = await newPerson();
        await expectOff(page, site);
        // The first site has everything that deleting needs, except that accounts are off.
        for (const path of [PROFILE, "/"]) await deleteAccount(site, path);
        expect(await storedName(juniper)).toBe("Juniper");
        if (settings.SUPABASE_URL === "") {
          await expect(page.getByText("Coming soon")).toBeVisible();
        } else {
          await button(page, "Start a pickup session").click();
          await expect(heading(page, "Your pickup session")).toBeVisible();
        }
      }),
    ),
  );
  // It does delete the account where accounts are on.
  await deleteAccount(accountsSite, PROFILE);
  expect(await storedName(juniper)).toBe("");
});
