// Accounts stay off until the owner has approved the terms and the privacy policy.
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { googleButton, newAccount, openAccount } from "./accounts";
import { withSite } from "./breaking";
import { button, field, heading, test } from "./pickup";
import { accountsSettings, accountsSite, pickupSite } from "./sites";
import { openAs, sendTeam, storedTeams } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

async function expectOff(page: Page, site: string) {
  await page.goto(`${site}/no-such-page`);
  const missing = await page.locator("body").innerText();
  for (const path of [
    "/account",
    "/account/callback",
    "/account/callback?code=wrong-code",
    "/account/teams/new",
    `/account/teams/${crypto.randomUUID()}`,
    "/account/join/no-such-code",
  ]) {
    const response = await page.goto(site + path);
    expect(response?.status(), path).toBe(404);
    expect(new URL(page.url()).pathname, path).toBe(path.split("?")[0]);
    expect(await page.locator("body").innerText(), path).toBe(missing);
  }
  await page.goto(site);
  await expect(heading(page, "VolleyFlex")).toBeVisible();
  await expect(page.locator('a[href*="/account"], a[href*="/auth"]')).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/sign in|account/i);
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
  await creating.route("**/account/teams/new", (route) => route.abort());
  const [form] = await Promise.all([
    creating.waitForRequest((one) => one.method() === "POST"),
    sendTeam(creating).click(),
  ]);
  const headers = await form.allHeaders();
  const sendForm = (site: string, path: string) =>
    request.post(site + path, {
      headers: { ...headers, origin: site, host: new URL(site).host },
      data: form.postDataBuffer()!,
    });
  for (const path of ["/account/teams/new", "/"]) await sendForm(pickupSite, path);
  expect(await storedTeams(juniper)).toBe("");
  // It does create a team where accounts are on.
  await sendForm(accountsSite, "/account/teams/new");
  expect(await storedTeams(juniper)).toContain("Falcons");
});

test("ACC-1 accounts stay off when a setting is missing or isn't exactly true", async ({
  newPerson,
}, testInfo) => {
  const port = 3400 + testInfo.parallelIndex * 3;
  await Promise.all(
    [
      { ...accountsSettings, ACCOUNTS_ON: "false" },
      { ...accountsSettings, SUPABASE_PUBLISHABLE_KEY: "" },
      { ...accountsSettings, SUPABASE_URL: "" },
    ].map((settings, index) =>
      withSite(port + index, settings, async (site) => {
        const page = await newPerson();
        await expectOff(page, site);
        if (settings.SUPABASE_URL === "") {
          await expect(page.getByText("Coming soon")).toBeVisible();
        } else {
          await button(page, "Start a pickup session").click();
          await expect(heading(page, "Your pickup session")).toBeVisible();
        }
      }),
    ),
  );
});
