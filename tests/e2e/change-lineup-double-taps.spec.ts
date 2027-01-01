// Buttons for changing a lineup that a double tap must not press by accident, because they appear
// or move when something else is pressed. The clock stands still, so the second tap is always too
// soon. See "Double taps" in docs/design/teams.md.
import { expect, type Locator, type Page } from "@playwright/test";
import { putSession } from "./accounts";
import { keepPressing, openWithClock } from "./breaking";
import {
  AGAIN,
  CHANGE,
  choose,
  expectNoForm,
  PUBLISH,
  SEES_NOTHING,
  SEVEN,
  SEVEN_PLAN,
  STAYS,
} from "./change-lineup";
import { gameForm, gamePath } from "./games";
import { closedGame, lockGame, type Setting } from "./lineups";
import { button, main, runAsOwner, settle, test } from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver", hasTouch: true, isMobile: true });

/** Taps the middle of a button, and gives back a way to tap the same place again. */
async function tap(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await target.boundingBox())!;
  const again = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  await again();
  return again;
}
/** Presses buttons that aren't ready, as a second tap would. */
async function pressTooSoon(page: Page, ...names: string[]) {
  for (const name of names) await button(page, name).click({ force: true });
  await settle(page);
}
const isOpen = (page: Page) => expect(main(page).getByText(SEES_NOTHING, { exact: true })).toBeVisible();
const version = ({ game }: Setting) => runAsOwner(`select version from public.lineups where game_id = '${game.id}'`);

/** The page of a locked game for the captain, with a clock that stands still. */
async function start(page: Page) {
  const setting = await closedGame({ ...SEVEN, Fern: null, Gorse: null });
  await lockGame(setting.game, SEVEN_PLAN);
  await putSession(page.context(), setting.juniper.session);
  await openWithClock(page, gamePath(setting.team, setting.game.id), button(page, CHANGE));
  await page.clock.runFor(1000);
  return setting;
}

test("LOCK-6 LOCK-10 QUAL-1 a double tap publishes once, and never opens or closes the form again", async ({ page }) => {
  const setting = await start(page);
  const before = await version(setting);
  let again = await tap(page, button(page, CHANGE));
  await isOpen(page);
  await again();
  await pressTooSoon(page, PUBLISH, AGAIN, "Cancel");
  await isOpen(page);
  await expect(main(page)).not.toContainText(STAYS);
  expect(await version(setting)).toBe(before);

  await choose(page, "Aster", "Middle");
  await choose(page, "Bramble", "Outside");
  await page.clock.runFor(1000);
  again = await tap(page, button(page, PUBLISH));
  await again();
  await expectNoForm(page);
  const published = await version(setting);
  expect(published).not.toBe(before);
  await again();
  await keepPressing(page, () => button(page, CHANGE).click({ force: true }));
  await expectNoForm(page);
  for (const name of ["Change game", "Cancel game"]) await button(page, name).click({ force: true });
  await settle(page);
  await expect(gameForm(page)).toHaveCount(0);
  await expect(button(page, "Yes, cancel it")).toHaveCount(0);
  expect(await version(setting)).toBe(published);

  await page.clock.runFor(1000);
  await button(page, CHANGE).tap();
  await isOpen(page);
  await page.clock.runFor(1000);
  again = await tap(page, button(page, "Cancel"));
  await expectNoForm(page);
  await again();
  await keepPressing(page, () => button(page, CHANGE).click({ force: true }));
  await expectNoForm(page);
});
