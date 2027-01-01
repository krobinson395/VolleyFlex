// What happens to an invite between opening the link and joining. The whole way from the
// link to the team is in accounts-teams.spec.ts.
import { expect } from "@playwright/test";
import {
  expectSignedIn,
  newAccount,
  openAccount,
  openProfile,
  pressGoogle,
  putSession,
  returnFromGoogle,
  signOut,
} from "./accounts";
import { button, heading, main, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  INVITED,
  inviteCookies,
  invitePath,
  joinQuestion,
  newTeam,
  storedTeams,
  WRONG_LINK,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite });

test("TEAM-4 QUAL-3 an invite is kept for an hour while someone signs in, until they say no or sign out", async ({
  page,
  context,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await page.goto(invitePath(team.code));
  await expect(heading(page, INVITED)).toBeVisible();
  expect(await inviteCookies(context), "before the button is pressed").toEqual([]);
  const google = await pressGoogle(page);
  const cookies = await inviteCookies(context);
  expect(cookies).toEqual([
    expect.objectContaining({ httpOnly: true, path: "/account", sameSite: "Lax" }),
  ]);
  const minutesLeft = (cookies[0].expires - Date.now() / 1000) / 60;
  expect(minutesLeft).toBeGreaterThan(58);
  expect(minutesLeft).toBeLessThan(61);

  const back = await context.newPage();
  await back.goto(await returnFromGoogle(google, marlowe));
  await expect(joinQuestion(back, "Falcons")).toBeVisible();
  await expectSignedIn(back, "Marlowe");
  expect(await inviteCookies(context)).toEqual(cookies);
  await button(back, "Not now").click();
  await expect(joinQuestion(back, "Falcons")).toHaveCount(0);
  await expectSignedIn(back, "Marlowe");
  expect(await inviteCookies(context)).toEqual([]);

  // As if they had pressed the button on another invite since.
  await context.addCookies(cookies);
  await openAccount(back);
  await expect(joinQuestion(back, "Falcons")).toBeVisible();
  await openProfile(back);
  await signOut(back);
  expect(await inviteCookies(context)).toEqual([]);
  expect(await storedTeams(marlowe), "nobody joined").toBe("");

  // The link can be reset within the hour, and someone can change their own cookies.
  await context.addCookies([{ ...cookies[0], value: "no-such-code" }]);
  await putSession(context, marlowe.session);
  await openAccount(back);
  await expect(main(back)).toContainText(WRONG_LINK);
  await expectSignedIn(back, "Marlowe");
  // The hour can pass while the page is open.
  await context.clearCookies({ name: cookies[0].name });
  await button(back, "Not now").click();
  await expect(main(back)).not.toContainText(WRONG_LINK);
});
