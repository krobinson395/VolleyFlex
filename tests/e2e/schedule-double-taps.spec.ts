// Buttons for games that a double tap must not press by accident, because they appear or
// move when something else is pressed. The clock stands still, so the second tap is always
// too soon. See docs/design/schedule.md.
import { expect, type Locator, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { keepPressing, openWithClock } from "./breaking";
import {
  backToTeam,
  dayIn,
  expectNoButtons,
  FILL,
  fillGame,
  gameField,
  gameForm,
  gamePath,
  newGame,
  newGamePath,
  openForm,
  saveAnswer,
  sendGame,
  storedAnswers,
  storedGames,
  storedLocations,
  toForm,
  YES_MOVE,
} from "./games";
import { button, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import { newTeam } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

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

test("SCH-1 QUAL-1 a double tap adds one game, and presses nothing on its page", async ({ newPerson }) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, newGamePath(team), gameForm(page));
  await fillGame(page, { day: dayIn(9), time: "19:00", location: "Main gym" });
  await page.clock.runFor(1000);
  const again = await tap(page, sendGame(page));
  await again();
  await expect(toForm(page, "Add another game")).toBeVisible();
  const added = await storedGames(team);
  await again();
  await pressTooSoon(page, "Cancel game", "Change game");
  await expect(button(page, "Yes, cancel it")).toHaveCount(0);
  await expect(gameForm(page)).toHaveCount(0);
  // The two that are beside each other, near the top.
  for (const link of [toForm(page, "Add another game"), backToTeam(page)]) {
    await keepPressing(page, () => link.click({ force: true, timeout: 2000 }));
  }
  await expect(page).toHaveURL(/\/games\/[\da-f-]{36}$/);
  expect(await storedLocations(team)).toBe("Main gym");
  expect(await storedGames(team)).toBe(added);
  await page.clock.runFor(1000);
  await toForm(page, "Add another game").tap();
  await expect(page).toHaveURL(/\?after=/);
});

test("SCH-3 QUAL-1 a double tap never clears the answers for a game", async ({ newPerson }) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await saveAnswer(juniper, game, { isComing: true, first: FILL });
  const before = await storedGames(team);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, gamePath(team, game.id), button(page, "Change game"));
  await openForm(page);
  await fillGame(page, { day: dayIn(9) });
  await page.clock.runFor(1000);
  const yes = button(page, YES_MOVE);
  let again = await tap(page, sendGame(page));
  await expect(yes).toBeVisible();
  await again();
  await pressTooSoon(page, YES_MOVE, "Go back");
  await keepPressing(page, () => yes.click({ force: true }));
  await expect(yes).toBeVisible();
  expect(await storedGames(team)).toBe(before);

  await page.clock.runFor(1000);
  again = await tap(page, button(page, "Go back"));
  await expect(yes).toHaveCount(0);
  await again();
  await keepPressing(page, () => sendGame(page).click({ force: true }));
  await expect(yes, "Go back again and again").toHaveCount(0);
  await expect(gameField(page, "day")).toHaveValue(dayIn(9));
  expect(await storedAnswers(game)).toBe("Juniper fill");

  await page.clock.runFor(1000);
  await sendGame(page).tap();
  // The half second only starts once the question is there.
  await expect(yes).toBeVisible();
  await page.clock.runFor(1000);
  again = await tap(page, yes);
  await again();
  await expect(gameForm(page)).toHaveCount(0);
  await again();
  await pressTooSoon(page, "Change game", "Cancel game");
  await expect(gameForm(page)).toHaveCount(0);
  await expect(button(page, "Yes, cancel it")).toHaveCount(0);
  expect(await storedAnswers(game)).toBe("");
  expect(await storedLocations(team)).toBe("Main gym");
});

test("SCH-4 QUAL-1 a double tap doesn't cancel a game", async ({ newPerson }) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  const before = await storedGames(team);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, gamePath(team, game.id), button(page, "Cancel game"));
  const yes = button(page, "Yes, cancel it");

  let again = await tap(page, button(page, "Cancel game"));
  await expect(yes).toBeVisible();
  await again();
  await pressTooSoon(page, "Yes, cancel it");
  await expect(yes).toBeVisible();
  await keepPressing(page, () => yes.click({ force: true }));
  expect(await storedGames(team)).toBe(before);

  again = await tap(page, button(page, "Keep the game"));
  await expect(yes).toHaveCount(0);
  await again();
  await pressTooSoon(page, "Cancel game", "Change game");
  await expect(yes, "Keep the game twice").toHaveCount(0);
  await expect(gameForm(page)).toHaveCount(0);

  await page.clock.runFor(1000);
  await button(page, "Cancel game").tap();
  await page.clock.runFor(1000);
  again = await tap(page, yes);
  await expect(main(page)).toContainText("Cancelled");
  await again();
  await settle(page);
  await expect(page).toHaveURL(gamePath(team, game.id));
  await expectNoButtons(page);
});
