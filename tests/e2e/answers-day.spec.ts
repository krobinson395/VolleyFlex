// An answer is only ever for the day that the page shows, also when the game moves while its
// page is open. See "An answer belongs to the day it was given for" in docs/design/schedule.md.
// A page that doesn't know about the move yet is in answers-form.spec.ts.
import { expect, type Page } from "@playwright/test";
import {
  answerField,
  answerForm,
  CANT_COME,
  COMING,
  dayIn,
  expectAnswerFilled,
  expectGame,
  expectOwnAnswer,
  fillAnswer,
  fillGame,
  gameForm,
  HAS_MOVED,
  moveGame,
  NOT_COMING,
  openEach,
  openForm,
  saveAnswer,
  sendAnswer,
  sendGame,
  storedAnswers,
  YES_MOVE,
  type Answer,
  type Game,
  type Setting,
} from "./games";
import { button, comeBack, test, told } from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const mine: Answer = { isComing: true, first: "Setter", second: "Libero" };

const move = ({ juniper, team, game }: Setting, days: number) =>
  moveGame(juniper, team, game, dayIn(days));
/** The captain moves the game on another device, and then the player comes back to this page. */
async function moveAndComeBack(setting: Setting, days: number) {
  const moved = await move(setting, days);
  await comeBack(setting.page, "Back");
  await expectGame(setting.page, moved);
  return moved;
}
const changeAnswer = async (page: Page) => {
  await button(page, "Change my answer").click();
  await expect(answerForm(page)).toBeVisible();
};
/** Checks that nothing was saved, that the page says so, and that it kept what was chosen. */
async function expectTold({ page, game }: Setting, chosen: Answer) {
  await expect(told(page, HAS_MOVED)).toBeVisible();
  await expectAnswerFilled(page, chosen);
  expect(await storedAnswers(game), "nothing was saved").toBe("");
}
/** Presses "Save" once, which has to be enough for the day that the page shows. */
async function saveFor({ page, game }: Setting, shows: Game, chosen: Answer, stored: string) {
  await expectGame(page, shows);
  await sendAnswer(page).click();
  await expectOwnAnswer(page, chosen);
  await expect(told(page, HAS_MOVED)).toHaveCount(0);
  await expectGame(page, shows);
  expect(await storedAnswers(game)).toBe(stored);
}

test("SCH-3 PREF-1 a captain who moves a game can answer for the new day right away", async ({ page }) => {
  /** With "Change game", on the page itself. */
  const moveHere = async ({ page, game }: Setting, asks: boolean) => {
    const moved = { ...game, day: dayIn(25) };
    await openForm(page);
    await fillGame(page, { day: moved.day });
    await sendGame(page).click();
    if (asks) await button(page, YES_MOVE).click();
    await expect(gameForm(page)).toHaveCount(0);
    await expectGame(page, moved);
    return moved;
  };
  await openEach(page, [
    // With and without someone else's answer, which the move clears.
    ...[false, true].map((asks) => async (setting: Setting) => {
      const { page, marlowe, game } = setting;
      if (asks) await saveAnswer(marlowe, game, NOT_COMING);
      const moved = await moveHere(setting, asks);
      await expectAnswerFilled(page, null);
      await fillAnswer(page, mine);
      await expect(told(page, HAS_MOVED)).toHaveCount(0);
      await saveFor(setting, moved, mine, "Juniper setter libero");
    }),
    async (setting) => {
      await fillAnswer(setting.page, mine);
      const moved = await moveHere(setting, false);
      await expectTold(setting, mine);
      await saveFor(setting, moved, mine, "Juniper setter libero");
    },
    async (setting) => {
      const { page, juniper, game } = setting;
      await saveAnswer(juniper, game, mine);
      await page.reload();
      await changeAnswer(page);
      const moved = await moveHere(setting, true);
      await expectTold(setting, mine);
      await saveFor(setting, moved, mine, "Juniper setter libero");
    },
  ]);
});

test("SCH-3 PREF-4 after coming back to a page whose game has moved, the first 'Save' is for the new day", async ({ page }) => {
  await openEach(
    page,
    [
      async (setting) => {
        await fillAnswer(setting.page, mine);
        const moved = await moveAndComeBack(setting, 25);
        await expectTold(setting, mine);
        await saveFor(setting, moved, mine, "Marlowe setter libero");
      },
    ],
    "Marlowe",
  );
});

test("SCH-3 PREF-4 an answer is never saved for a day that the page wasn't showing, also when the game moves back", async ({
  page,
}) => {
  /** The page shows one day, and the game moves on to another before "Save". */
  const expectRefused = async (setting: Setting, chosen: Answer, days: number, stored: string) => {
    const { page, game } = setting;
    const now = await move(setting, days);
    await sendAnswer(page).click();
    // By then the answer has come.
    await expectGame(page, now);
    expect(await storedAnswers(game), "nothing was saved").toBe("");
    await expectTold(setting, chosen);
    await saveFor(setting, now, chosen, stored);
  };
  await openEach(
    page,
    [
      // Back to the first day, or on to a third one.
      ...[20, 26].flatMap((days) => [
        async (setting: Setting) => {
          await fillAnswer(setting.page, mine);
          await moveAndComeBack(setting, 25);
          await expectRefused(setting, mine, days, "Marlowe setter libero");
        },
        async (setting: Setting) => {
          await moveAndComeBack(setting, 25);
          await fillAnswer(setting.page, mine);
          await expectRefused(setting, mine, days, "Marlowe setter libero");
        },
      ]),
      async (setting) => {
        const { page, marlowe, game } = setting;
        await saveAnswer(marlowe, game, COMING);
        await page.reload();
        await changeAnswer(page);
        await answerField(page, CANT_COME).check();
        await moveAndComeBack(setting, 25);
        await expectRefused(setting, NOT_COMING, 20, "Marlowe no");
      },
    ],
    "Marlowe",
  );
});
