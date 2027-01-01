// Accounts stay off until the owner has approved the terms and the privacy policy.
import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { googleButton, newAccount, openAccount } from "./accounts";
import { field, test } from "./pickup";
import { accountsSite, pickupSite } from "./sites";
import { openAs, sendTeam, storedTeams } from "./teams";

test.describe.configure({ mode: "parallel" });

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
