// Saving a game from a page that was opened before something else changed it, for
// example in another tab. See "Saving from an old page" in docs/design/schedule.md.
import { expect, type Locator, type Page } from "@playwright/test";
import { loseNextAnswer, loseNextForm } from "./breaking";
import {
  dayIn,
  expectFilled,
  expectGame,
  fillGame,
  GAME_CHANGED,
  gameForm,
  newGame,
  openEach,
  openForm,
  sendGame,
  storedGames,
  storedLocations,
  type Details,
  type Setting,
} from "./games";
import { button, main, test, told } from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

/** Opens the same page in another tab. */
async function openTab(page: Page) {
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  return tab;
}

/**
 * Presses "Cancel", and waits until the page shows how things are now. A page that was loaded
 * again takes a moment until its buttons work.
 */
async function cancelTo(page: Page, showsNow: () => Promise<unknown>) {
  await button(page, "Cancel").click();
  await expect(button(page, "Cancel")).toHaveCount(0);
  await showsNow();
  await page.waitForLoadState();
}

async function saveGame(page: Page, details: Partial<Details>) {
  await fillGame(page, details);
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
}

/** Presses a button, and loses the answer after the work is done, or the form on its way there. */
async function lose(send: Locator, what: "the answer" | "the form" = "the answer") {
  const page = send.page();
  await (what === "the answer" ? loseNextAnswer : loseNextForm)(page);
  await send.click();
  await expect(told(page, /We got no answer|Check your connection/)).toBeVisible();
  // It only goes away once there is a new answer, so this can tell them apart.
  await expect(send).toBeEnabled();
}

test("SCH-3 new notes in one tab don't undo a move in another", async ({ page }) => {
  await openEach(page, [
    async ({ page, team, game }) => {
      const other = await openTab(page);
      await openForm(page);
      await openForm(other);
      const moved = { ...game, day: dayIn(25), time: "18:15" };
      await saveGame(other, moved);
      await expectGame(other, moved);
      const before = await storedGames(team);

      await fillGame(page, { notes: "Side door" });
      // Pressing it again doesn't save it either.
      for (const times of ["once", "twice"]) {
        await sendGame(page).click();
        await expect(told(page, GAME_CHANGED), times).toBeVisible();
        await expectFilled(page, { day: game.day, notes: "Side door" });
        expect(await storedGames(team), times).toBe(before);
      }
      await cancelTo(page, () => expectGame(page, moved));
      await openForm(page);
      await expectFilled(page, { day: moved.day, time: moved.time, notes: "" });
      await saveGame(page, { notes: "Side door" });
      await expectGame(page, moved);
      await expect(main(page)).toContainText("Side door");
    },
  ]);
});

test("SCH-3 after a lost answer, something else can be saved, but never over a change from another tab", async ({
  page,
}) => {
  await openEach(page, [
    ...(["the answer", "the form"] as const).map((lost) => async ({ page, team, game }: Setting) => {
      await openForm(page);
      await fillGame(page, { location: "New gym" });
      await lose(sendGame(page));
      expect(await storedLocations(team), "it was saved").toBe("New gym");
      // Once more, and this time it may not even have arrived.
      await fillGame(page, { location: "Newer gym", notes: "Side door" });
      await lose(sendGame(page), lost);
      expect(await storedLocations(team)).toBe(lost === "the form" ? "New gym" : "Newer gym");
      await saveGame(page, { location: "Newest gym" });
      await expectGame(page, { ...game, location: "Newest gym" });
      expect(await storedLocations(team)).toBe("Newest gym");
    }),
    async ({ page, team, game }) => {
      await openForm(page);
      await fillGame(page, { location: "New gym" });
      await lose(sendGame(page));
      await saveGame(page, { location: "Newer gym", day: dayIn(25) });
      await expectGame(page, { ...game, location: "Newer gym", day: dayIn(25) });
      expect(await storedLocations(team)).toBe("Newer gym");
    },
    async ({ page, juniper, team, game }) => {
      await openForm(page);
      await fillGame(page, { location: "New gym" });
      await lose(sendGame(page));
      await newGame(juniper, team, { ...game, location: "New gym", notes: "Bring both shirts." });
      const before = await storedGames(team);
      for (const location of ["Newer gym", "Newer gym", "New gym"]) {
        await fillGame(page, { location });
        await sendGame(page).click();
        await expect(told(page, GAME_CHANGED)).toBeVisible();
        await expectFilled(page, { location });
        await expect(sendGame(page)).toBeEnabled();
        expect(await storedGames(team), location).toBe(before);
      }
      await cancelTo(page, () => expect(main(page)).toContainText("Bring both shirts."));
    },
  ]);
});
