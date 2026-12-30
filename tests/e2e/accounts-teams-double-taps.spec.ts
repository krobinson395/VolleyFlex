// Buttons that a double tap must not press by accident, because they appear or move when
// something else is pressed. The clock stands still, so the second tap is always too soon.
import { expect, type Locator, type Page } from "@playwright/test";
import { adultField, expectSignedIn, nameField, newAccount, putSession, saveButton, signOutButton } from "./accounts";
import { openWithClock } from "./breaking";
import { button, expectFocusKept, field, heading, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  addTeammates,
  askToReset,
  expectAsked,
  expectPlayers,
  FULL,
  inviteCookies,
  joinQuestion,
  joinTeam,
  keepInvite,
  manage,
  manageButton,
  newTeam,
  sendDeletion,
  storedTeams,
  teamPath,
  wordField,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite });

/** Presses a button that isn't ready, as a second tap would. */
async function pressTooSoon(page: Page, name: string) {
  await button(page, name).click({ force: true });
  await settle(page);
}

/** Presses every 700 ms. Each press is too soon, because it starts the second again. */
async function keepPressing(page: Page, press: () => Promise<unknown>) {
  for (let count = 0; count < 2; count += 1) {
    await page.clock.runFor(700);
    await press();
  }
  await settle(page);
}

const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });

test("TEAM-4 a double tap doesn't reset the invite link", async ({ page, context }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await putSession(context, juniper.session);
  await openWithClock(page, teamPath(team.id), button(page, "Copy invite link"));
  const before = await storedTeams(juniper);

  await askToReset(page);
  await keepPressing(page, () => button(page, "Yes, reset it").click({ force: true }));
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
      await keepPressing(page, press);
      await expect(input, `${opener}, then ${way} again and again`).toHaveCount(0);
      await page.clock.runFor(1000);
      await expect(button(page, opener)).toBeVisible();
      await button(page, opener).tap();
      await expect(input).toBeVisible();
    }),
  );
});

/** Taps a button, and the same place again as soon as this shows what the first tap did. */
async function doubleTap(page: Page, target: Locator, hasChanged: () => Promise<unknown>) {
  await target.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await target.boundingBox())!;
  const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  await tap();
  await hasChanged();
  await tap();
  await page.waitForTimeout(200);
}
const isGone = (target: Locator) => () => expect(target).toHaveCount(0);
const isThere = (target: Locator) => () => expect(target).toBeVisible();

test("TEAM-2 TEAM-5 QUAL-1 a double tap doesn't remove anyone, hand over the team or leave it", async ({
  newPerson,
}) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const people = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const [juniper, marlowe, aster] = people;
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await joinTeam(aster, team.code);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, teamPath(team.id), button(page, "Copy invite link"));
  const before = await storedTeams(...people);
  const isAsked = page.getByRole("button", { name: /^Yes, / });

  const isClosed = async () => {
    await expect(button(page, "Make captain")).toHaveCount(0);
    await expect(isAsked).toHaveCount(0);
    await expect(manageButton(page, "Marlowe")).toBeVisible();
    await page.clock.runFor(1000);
  };

  await doubleTap(page, manageButton(page, "Marlowe"), isThere(button(page, "Make captain")));
  await doubleTap(page, button(page, "Cancel"), isGone(button(page, "Make captain")));
  await isClosed();
  for (const [choice, yes] of [
    ["Make captain", "Yes, hand over"],
    ["Remove from team", "Yes, remove"],
  ] as const) {
    await manageButton(page, "Marlowe").tap();
    await button(page, choice).click({ force: true });
    await expect.soft(isAsked, `${choice}, too soon`).toHaveCount(0);
    await page.clock.runFor(1000);
    await doubleTap(page, button(page, choice), isThere(button(page, yes)));
    await pressTooSoon(page, yes);
    expect(await storedTeams(...people), yes).toBe(before);
    await expectAsked(page, "Marlowe", choice);
    await doubleTap(page, button(page, "Cancel"), isGone(isAsked));
    await isClosed();
  }

  await manageButton(page, "Marlowe").tap();
  await page.clock.runFor(1000);
  await button(page, "Remove from team").tap();
  await page.clock.runFor(1000);
  await doubleTap(page, button(page, "Yes, remove"), () =>
    expectPlayers(page, [["Juniper", "Captain", "You"], ["Aster"]]),
  );
  // This one moved up.
  await manageButton(page, "Aster").click({ force: true });
  await expect.soft(button(page, "Make captain"), "Manage, after removing").toHaveCount(0);

  await page.clock.runFor(1000);
  await manage(page, "Aster");
  await page.clock.runFor(1000);
  await button(page, "Make captain").tap();
  await page.clock.runFor(1000);
  await doubleTap(page, button(page, "Yes, hand over"), isThere(button(page, "Leave team")));
  await button(page, "Leave team").click({ force: true });
  await expect.soft(isAsked, "Leave team, after handing over").toHaveCount(0);

  await page.clock.runFor(1000);
  await doubleTap(page, button(page, "Leave team"), isThere(button(page, "Yes, leave")));
  await pressTooSoon(page, "Yes, leave");
  expect(await storedTeams(juniper)).not.toBe("");
  await doubleTap(page, button(page, "Stay"), isGone(isAsked));
  await expect.soft(isAsked, "Stay twice").toHaveCount(0);
  await page.clock.runFor(1000);
  await button(page, "Leave team").tap();
  await page.clock.runFor(1000);
  await doubleTap(page, button(page, "Yes, leave"), isThere(heading(page, "Your account")));
  await pressTooSoon(page, "Sign out");
  await expectSignedIn(page, "Juniper");
  await keepPressing(page, () => link(page, "Create a team").click({ force: true, timeout: 2000 }));
  await expect(page).toHaveURL("/account");
  await page.clock.runFor(1000);
  await link(page, "Create a team").tap();
  await expect(page).toHaveURL("/account/teams/new");
});

test("TEAM-9 QUAL-1 a double tap doesn't press anything in the form for deleting a team, or after it", async ({
  newPerson,
}) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const [team, other] = await Promise.all([newTeam(juniper), newTeam(juniper, "Night Owls")]);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, teamPath(team.id), button(page, "Copy invite link"));

  await doubleTap(page, button(page, "Delete team"), isThere(wordField(page)));
  // Pressing it without the word would show a mistake.
  await sendDeletion(page).click({ force: true });
  await expect.soft(wordField(page)).not.toHaveAttribute("aria-invalid", "true");
  await doubleTap(page, button(page, "Keep the team"), isGone(wordField(page)));
  await pressTooSoon(page, "Delete team");
  await expect.soft(wordField(page), "Keep the team twice").toHaveCount(0);
  await page.clock.runFor(1000);
  await button(page, "Delete team").tap();
  await wordField(page).fill("DELETE");
  await page.clock.runFor(1000);
  await doubleTap(page, sendDeletion(page), isThere(heading(page, "Your account")));
  await pressTooSoon(page, "Sign out");
  await expectSignedIn(page, "Juniper");
  expect(await storedTeams(juniper)).not.toContain(team.id);
  await keepPressing(page, () => link(page, "Night Owls").click({ force: true, timeout: 2000 }));
  await expect(page).toHaveURL("/account");
  await page.clock.runFor(1000);
  await link(page, "Night Owls").tap();
  await expect(page).toHaveURL(teamPath(other.id));
});
