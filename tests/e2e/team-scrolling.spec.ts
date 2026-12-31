// What opens on "Manage team", or on the page of a game, never scrolls the page under someone's
// finger. See "Rules" in docs/design/running-a-team.md. The clock stands still, so each tap
// comes at an exact moment.
import { expect, type Locator, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { openWithClock } from "./breaking";
import {
  dayIn,
  fillGame,
  gameField,
  gamePath,
  newGame,
  NOT_COMING,
  openForm,
  saveAnswer,
  sendGame,
  storedAnswers,
  YES_MOVE,
} from "./games";
import { button, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import { joinTeam, manageButton, managePath, newTeam, storedTeams, wordField } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "For phones");
test.use({ baseURL: accountsSite });

const HEIGHT = 740;
const isAsked = (page: Page) => page.getByRole("button", { name: /^Yes, / });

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
const scrollTop = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** Checks that all of this is on the screen, which scrolling can take a moment to do. */
async function expectOnScreen(page: Page, ...targets: Locator[]) {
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

for (const [choice, yes, after] of [
  ["Make captain", "Yes, hand over", "Leave team"],
  ["Remove from team", "Yes, remove", "Change team"],
] as const) {
  test(`TEAM-2 TEAM-5 QUAL-1 "${choice}" at the bottom of the screen never leads a second tap to "${yes}"`, async ({
    newPerson,
  }) => {
    const { page, stored } = await openPage(newPerson);
    const before = await stored();
    for (const top of [696, 672]) {
      for (const pause of [550, 700]) {
        await test.step(`at ${top}, and again after ${pause} ms`, async () => {
          await manageButton(page, "Marlowe").tap();
          await expect(button(page, choice)).toBeVisible();
          await page.clock.runFor(1200);
          await isReady(button(page, choice));
          const again = await tapAt(page, button(page, choice), top);
          await expect(button(page, yes)).toBeVisible();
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
    await expect(button(page, choice)).toBeVisible();
    await page.clock.runFor(1200);
    await isReady(button(page, choice));
    await tapAt(page, button(page, choice), 696);
    await expect(button(page, yes)).toBeVisible();
    await page.clock.runFor(550);
    await expectOnScreen(page, main(page).getByText(/^(Make|Remove) Marlowe/), button(page, yes), button(page, "Cancel"));
    await isWaiting(button(page, yes));
    await page.clock.runFor(350);
    await settle(page);
    await isWaiting(button(page, yes));
    await page.clock.runFor(200);
    await isReady(button(page, yes));
    await button(page, yes).tap();
    await expect(button(page, after)).toBeVisible();
    await expect.poll(stored).not.toBe(before);
  });
}

test("TEAM-2 TEAM-5 QUAL-1 'Manage' at the bottom of the screen brings its choices into view after half a second, not before", async ({
  newPerson,
}) => {
  const { page, stored } = await openPage(newPerson);
  const before = await stored();
  const choices = ["Make captain", "Remove from team", "Cancel"].map((name) => button(page, name));
  const again = await tapAt(page, manageButton(page, "Marlowe"), 696);
  await expect(choices[0]).toBeVisible();
  const start = await scrollTop(page);
  await page.clock.runFor(450);
  await settle(page);
  expect(await scrollTop(page), "before the half second is over").toBe(start);
  await page.clock.runFor(100);
  await expectOnScreen(page, ...choices);
  expect(await scrollTop(page), "after it").toBeGreaterThan(start);
  // What is under the finger now doesn't work yet.
  await isWaiting(choices[0]);
  await again();
  await settle(page);
  await expect(isAsked(page)).toHaveCount(0);
  expect(await stored()).toBe(before);
});

test("TEAM-4 TEAM-6 TEAM-9 QUAL-1 nothing that opens on 'Manage team' scrolls the page at once", async ({
  newPerson,
}) => {
  const { page } = await openPage(newPerson);
  for (const [opener, close, opened] of [
    ["Reset invite link", "Keep it", button(page, "Yes, reset it")],
    ["Change team", "Cancel", button(page, "Save")],
    ["Delete team", "Keep the team", wordField(page)],
  ] as const) {
    await test.step(opener, async () => {
      await tapAt(page, button(page, opener), 696);
      await expect(opened).toBeVisible();
      const start = await scrollTop(page);
      await expect.soft(button(page, close), "it is off the screen at first").not.toBeInViewport();
      await page.clock.runFor(450);
      await settle(page);
      expect.soft(await scrollTop(page), "before the half second is over").toBe(start);
      await page.clock.runFor(100);
      await expectOnScreen(page, opened, button(page, close));
      await page.clock.runFor(1000);
      await button(page, close).tap();
      await expect(opened).toHaveCount(0);
      await page.clock.runFor(1200);
    });
  }
});

// The question opens where the form began.
for (const { what, sends, top } of [
  { what: "Enter in 'Date' near the bottom of the screen", sends: "Date", top: 690 },
  { what: "a tap on 'Save' when the form began above the screen", sends: "Save", top: 400 },
] as const) {
  test(`SCH-3 QUAL-1 the question about clearing answers comes into view with both its buttons, after ${what}`, async ({
    newPerson,
  }) => {
    const juniper = await newAccount("Juniper");
    const team = await newTeam(juniper);
    const game = await newGame(juniper, team);
    await saveAnswer(juniper, game, NOT_COMING);
    const page = await newPerson({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 360, height: HEIGHT },
    });
    await putSession(page.context(), juniper.session);
    await openWithClock(page, gamePath(team, game.id), button(page, "Change game"));
    await makeRoom(page);
    // Edge moves the page along when the form gets shorter. Not every browser does.
    await page.addStyleTag({ content: "html { overflow-anchor: none }" });
    await openForm(page);
    await page.clock.runFor(1200);
    await fillGame(page, { day: dayIn(9) });

    const question = main(page).getByText(/^Moving this game to another day/);
    const [yes, back] = [button(page, YES_MOVE), button(page, "Go back")];
    if (sends === "Save") {
      await tapAt(page, sendGame(page), top);
    } else {
      await scrollTo(gameField(page, "day"), top);
      await gameField(page, "day").press("Enter");
    }
    await expect(yes).toBeVisible();
    const start = await scrollTop(page);
    const cutOff = sends === "Save" ? question : yes;
    await expect.soft(cutOff, "it is off the screen at first").not.toBeInViewport({ ratio: 1 });
    await page.clock.runFor(450);
    await settle(page);
    expect.soft(await scrollTop(page), "before the half second is over").toBe(start);
    await page.clock.runFor(100);
    await expectOnScreen(page, question, yes, back);
    const space = async () => {
      const boxes = await Promise.all([yes, back].map((one) => one.boundingBox()));
      return HEIGHT - Math.max(...boxes.map((box) => box!.y + box!.height));
    };
    await expect.poll(space, "the space below the buttons").toBeGreaterThanOrEqual(8);
    await isWaiting(yes);
    await isWaiting(back);
    await page.clock.runFor(350);
    await settle(page);
    await isWaiting(yes);
    await page.clock.runFor(200);
    await isReady(yes);
    expect(await storedAnswers(game)).toBe("Juniper no");
    await yes.tap();
    await expect(yes).toHaveCount(0);
    await expect.poll(() => storedAnswers(game)).toBe("");
  });
}
