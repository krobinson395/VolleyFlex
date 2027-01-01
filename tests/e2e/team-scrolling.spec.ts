// What opens on "Manage team" never scrolls the page under someone's finger. See "Rules" in docs/design/running-a-team.md. The clock stands still, so each tap
// comes at an exact moment.
import { expect, type Locator, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { openWithClock } from "./breaking";
import { button, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import { joinTeam, manageButton, managePath, newTeam, storedTeams } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite });

const HEIGHT = 740;

/** The page for a captain with two players, with a clock that stands still. */
async function openPage(newPerson: (options: object) => Promise<Page>) {
  const people = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const team = await newTeam(people[0]);
  for (const one of people.slice(1)) await joinTeam(one, team.code);
  const page = await newPerson({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 360, height: HEIGHT },
  });
  await putSession(page.context(), people[0].session);
  await openWithClock(page, managePath(team.id), button(page, "Copy invite link"));
  await makeRoom(page);
  return { page, stored: () => storedTeams(...people) };
}
/** To put anything at any height, as with a longer list of players. */
const makeRoom = (page: Page) =>
  page.addStyleTag({ content: `main { padding-block: ${HEIGHT}px !important }` });

/** Scrolls until this is so far from the top. Gives back where it is then. */
async function scrollTo(target: Locator, top: number) {
  await target.evaluate((element, top) => {
    window.scrollBy({ top: element.getBoundingClientRect().top - top, behavior: "instant" });
  }, top);
  const box = (await target.boundingBox())!;
  expect(Math.abs(box.y - top), "where it is").toBeLessThan(2);
  return box;
}
/** Scrolls until this is so far from the top, taps it, and gives back a way to tap there again. */
async function tapAt(page: Page, target: Locator, top: number) {
  const { x, y, width, height } = await scrollTo(target, top);
  const again = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  await again();
  return again;
}

/** Checks that all of this is on the screen, which scrolling can take a moment to do. */
async function expectOnScreen(...targets: Locator[]) {
  for (const target of targets) {
    await expect(target).toBeVisible();
    await expect
      .poll(async () => {
        const { y, height } = (await target.boundingBox())!;
        return y >= -1 && y + height <= HEIGHT + 1;
      }, `${target} is on the screen`)
      .toBe(true);
  }
}
const isReady = (target: Locator) => expect(target).not.toHaveAttribute("aria-disabled", "true");
const isWaiting = (target: Locator) => expect(target).toHaveAttribute("aria-disabled", "true");

test('TEAM-2 TEAM-5 QUAL-1 "Remove from team" at the bottom of the screen never leads a second tap to "Yes, remove"', async ({
  newPerson,
}) => {
  const { page, stored } = await openPage(newPerson);
  const before = await stored();
  for (const top of [696, 672]) {
    for (const pause of [550, 700]) {
      await test.step(`at ${top}, and again after ${pause} ms`, async () => {
        await manageButton(page, "Marlowe").tap();
        await expect(button(page, "Remove from team")).toBeVisible();
        await page.clock.runFor(1200);
        await isReady(button(page, "Remove from team"));
        const again = await tapAt(page, button(page, "Remove from team"), top);
        await expect(button(page, "Yes, remove")).toBeVisible();
        await page.clock.runFor(pause);
        await settle(page);
        await again();
        await settle(page);
        expect(await stored()).toBe(before);
        // The tap can have pressed "Cancel", which changes nothing.
        await page.reload();
        await makeRoom(page);
        await expect(button(page, "Copy invite link")).toBeEnabled();
      });
    }
  }

  // Without a second tap, it waits once more after scrolling, and then works.
  await manageButton(page, "Marlowe").tap();
  await expect(button(page, "Remove from team")).toBeVisible();
  await page.clock.runFor(1200);
  await isReady(button(page, "Remove from team"));
  await tapAt(page, button(page, "Remove from team"), 696);
  await expect(button(page, "Yes, remove")).toBeVisible();
  await page.clock.runFor(550);
  await expectOnScreen(main(page).getByText(/^Remove Marlowe/), button(page, "Yes, remove"), button(page, "Cancel"));
  await isWaiting(button(page, "Yes, remove"));
  await page.clock.runFor(350);
  await settle(page);
  await isWaiting(button(page, "Yes, remove"));
  await page.clock.runFor(200);
  await isReady(button(page, "Yes, remove"));
  await button(page, "Yes, remove").tap();
  await expect(button(page, "Change team")).toBeVisible();
  await expect.poll(stored).not.toBe(before);
});
