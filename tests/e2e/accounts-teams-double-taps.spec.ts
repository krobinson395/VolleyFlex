// Buttons that a double tap must not press by accident, because they appear or move when
// something else is pressed. The clock stands still, so the second tap is always too soon.
import { expect, type Page } from "@playwright/test";
import { adultField, expectSignedIn, nameField, newAccount, putSession, saveButton, signOutButton } from "./accounts";
import { openWithClock } from "./breaking";
import { button, expectFocusKept, field, heading, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  addTeammates,
  askToReset,
  FULL,
  inviteCookies,
  joinQuestion,
  keepInvite,
  newTeam,
  storedTeams,
  teamPath,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite });

/** Presses a button that isn't ready, as a second tap would. */
async function pressTooSoon(page: Page, name: string) {
  await button(page, name).click({ force: true });
  await settle(page);
}

test("TEAM-4 a double tap doesn't reset the invite link", async ({ page, context }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await putSession(context, juniper.session);
  await openWithClock(page, teamPath(team.id), button(page, "Copy invite link"));
  const before = await storedTeams(juniper);

  await askToReset(page);
  await pressTooSoon(page, "Yes, reset it");
  expect(await storedTeams(juniper)).toBe(before);
  await button(page, "Keep it").click();
  await pressTooSoon(page, "Reset invite link");
  await expect(button(page, "Yes, reset it")).toHaveCount(0);
  await page.clock.runFor(1000);

  await button(page, "Change team").click();
  await button(page, "Cancel").click();
  await pressTooSoon(page, "Reset invite link");
  await expect(button(page, "Yes, reset it")).toHaveCount(0);
  await page.clock.runFor(1000);
  await askToReset(page);
  await page.clock.runFor(1000);
  await button(page, "Yes, reset it").click();
  await expect(field(page, "Invite link")).not.toHaveValue(new RegExp(team.code));
});

test("ACC-1 TEAM-4 QUAL-2 a double tap doesn't join a team or sign out", async ({
  page,
  context,
}) => {
  const [juniper, marlowe] = await Promise.all([newAccount("Juniper"), newAccount()]);
  const team = await newTeam(juniper);
  await putSession(context, marlowe.session);
  await keepInvite(context, team.code);
  await openWithClock(page, "/account", nameField(page));
  await nameField(page).fill("Marlowe");
  await adultField(page).check();
  await saveButton(page).click();
  await expect(joinQuestion(page, "Falcons")).toBeVisible();
  await pressTooSoon(page, "Join team");
  await pressTooSoon(page, "Not now");
  await expect(joinQuestion(page, "Falcons")).toBeVisible();
  expect(await storedTeams(marlowe)).toBe("");
  await expectFocusKept(page);

  await page.clock.runFor(1000);
  await addTeammates(team, 13);
  await button(page, "Join team").click();
  await expect(main(page)).toContainText(FULL);
  // "Not now" is where "Join team" was.
  await pressTooSoon(page, "Not now");
  await expect(main(page)).toContainText(FULL);
  expect(await inviteCookies(context)).toHaveLength(1);
  await page.clock.runFor(1000);
  await button(page, "Not now").click();
  await expect(main(page)).not.toContainText(FULL);
  await pressTooSoon(page, "Sign out");
  await expectSignedIn(page, "Marlowe");
  expect(await inviteCookies(context)).toEqual([]);
  await expect(heading(page, "Your account")).toBeVisible();
  await expect(main(page)).toContainText("You're not on a team yet.");
  await page.clock.runFor(1000);
  await signOutButton(page).click();
  await expect(signOutButton(page)).toHaveCount(0);
});

test("ACC-2 TEAM-6 closing a form with a double tap or Enter twice doesn't open it again", async ({
  newPerson,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await Promise.all(
    ([
      ["Change team", "Cancel"],
      ["Change team", "Save"],
      ["Change team", "Enter"],
      ["Change name", "Enter"],
    ] as const).map(async ([opener, way]) => {
      const page = await newPerson({ hasTouch: true, isMobile: true });
      await putSession(page.context(), juniper.session);
      const path = opener === "Change team" ? teamPath(team.id) : "/account";
      await openWithClock(page, path, button(page, opener));
      const input = opener === "Change team" ? field(page, "Team name") : nameField(page);
      await button(page, opener).tap();
      await expect(input).toBeFocused();
      let press = () => page.keyboard.press("Enter");
      if (way !== "Enter") {
        await button(page, way).scrollIntoViewIfNeeded();
        const { x, y, width, height } = (await button(page, way).boundingBox())!;
        press = () => page.touchscreen.tap(x + width / 2, y + height / 2);
      }
      await press();
      await expect(input).toHaveCount(0);
      await page.clock.runFor(300);
      await press();
      await settle(page);
      await expect.soft(input, `${opener}, then ${way} twice`).toHaveCount(0);
      await page.clock.runFor(1000);
      await expect(button(page, opener)).toBeVisible();
      await button(page, opener).tap();
      await expect(input).toBeVisible();
    }),
  );
});
