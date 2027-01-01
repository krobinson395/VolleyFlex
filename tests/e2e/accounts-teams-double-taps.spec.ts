// Buttons that a double tap must not press by accident, because they appear or move when
// something else is pressed. The clock stands still, so the second tap is always too soon.
import { expect, type Locator, type Page } from "@playwright/test";
import { expectSignedIn, newAccount, putSession } from "./accounts";
import { keepPressing, openWithClock } from "./breaking";
import { button, heading, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  expectAsked,
  expectOthers,
  joinTeam,
  manage,
  manageButton,
  managePath,
  newTeam,
  storedTeams,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite });

/** Presses a button that isn't ready, as a second tap would. */
async function pressTooSoon(page: Page, name: string) {
  await button(page, name).click({ force: true });
  await settle(page);
}

const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });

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
  await openWithClock(page, managePath(team.id), button(page, "Copy invite link"));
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
    expectOthers(page, ["Aster"]),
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
  await doubleTap(page, button(page, "Yes, leave"), isThere(heading(page, "Dashboard")));
  await expectSignedIn(page, "Juniper");
  for (const name of ["Create a team", "Your account"]) {
    await keepPressing(page, () => link(page, name).click({ force: true, timeout: 2000 }));
  }
  await expect(page).toHaveURL("/account");
  await page.clock.runFor(1000);
  await link(page, "Create a team").tap();
  await expect(page).toHaveURL("/account/teams/new");
});
