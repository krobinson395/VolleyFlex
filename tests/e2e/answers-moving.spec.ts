// Moving a game that players have answered for. Another day clears their answers, so the page
// asks first (SCH-3). See "The game" in docs/design/schedule.md.
import { expect, type Page } from "@playwright/test";
import { loseNextAnswer } from "./breaking";
import {
  answerForOthers,
  COMING,
  dayIn,
  expectFilled,
  expectGame,
  expectLists,
  FILL,
  fillGame,
  GAME_CHANGED,
  gameField,
  gameForm,
  MAYBE_ADDED,
  movingQuestion,
  newGame,
  newGamePath,
  NOT_COMING,
  openEach,
  openForm,
  saveAnswer,
  sendGame,
  storedAnswers,
  storedGames,
  storedLocations,
  toForm,
  YES_MOVE,
  type Setting,
} from "./games";
import { button, expectFocusKept, main, runAsOwner, settle, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const typed = { day: dayIn(25), time: "18:15", location: "New gym", opponent: "Crows", notes: "Side door" };
const expectAsked = async (page: Page, answers: string) => {
  await expect(main(page)).toContainText(movingQuestion(answers), { useInnerText: true });
  await expect(button(page, YES_MOVE)).toBeVisible();
  await expect(button(page, "Go back")).toBeVisible();
};
const askToMove = async (page: Page, answers: string) => {
  await openForm(page);
  await fillGame(page, typed);
  await sendGame(page).click();
  await expectAsked(page, answers);
};
const expectMoved = async ({ page, team, game }: Setting) => {
  await expect(gameForm(page)).toHaveCount(0);
  await expect(button(page, YES_MOVE)).toHaveCount(0);
  await expectGame(page, typed);
  await expect(main(page)).toContainText("Side door");
  expect(await storedAnswers(game)).toBe("");
  expect(await storedGames(team)).toContain("New gym");
};

test("SCH-3 moving a game to another day says how many answers that clears, and 'Go back' keeps everything that was typed", async ({
  page,
}) => {
  await openEach(page, [
    // Someone who can't come has to answer again too.
    ...(
      [
        ["the 1 answer", 0],
        ["both answers", 1],
        ["all 3 answers", 2],
      ] as const
    ).map(([answers, others]) => async (setting: Setting) => {
      const { page, marlowe, team, game } = setting;
      await saveAnswer(marlowe, game, NOT_COMING);
      if (others === 1) await saveAnswer(setting.juniper, game, COMING);
      if (others === 2) {
        await addTeammates(team, 1);
        await answerForOthers(game, { isComing: true, first: "Setter", second: FILL });
      }
      await page.reload();
      const before = [await storedGames(team), await storedAnswers(game)];
      await askToMove(page, answers);
      await expectFocusKept(page);
      await button(page, "Go back").click();
      await expect(button(page, YES_MOVE)).toHaveCount(0);
      await expectFilled(page, typed);
      await expectFocusKept(page);
      expect([await storedGames(team), await storedAnswers(game)], "nothing was saved").toEqual(before);
      await sendGame(page).click();
      await expectAsked(page, answers);
      await button(page, YES_MOVE).click();
      await expectMoved(setting);
      const names = ["Juniper You", "Marlowe", ...(others === 2 ? ["Player 1"] : [])];
      await expectLists(page, [
        ["Coming", []],
        ["No answer yet", names],
      ]);
    }),
    // It asks nothing for a move that clears nothing.
    async ({ page, marlowe, game }) => {
      await saveAnswer(marlowe, game, { isComing: true, first: "Middle", second: "Setter" });
      await openForm(page);
      const changed = { ...typed, day: game.day };
      await fillGame(page, changed);
      await sendGame(page).click();
      await expect(gameForm(page)).toHaveCount(0);
      await expectGame(page, changed);
      await expect(button(page, YES_MOVE)).toHaveCount(0);
      expect(await storedAnswers(game)).toBe("Marlowe middle setter");
    },
    // After going back, the same day keeps the answers.
    async ({ page, marlowe, game }) => {
      await saveAnswer(marlowe, game, NOT_COMING);
      await askToMove(page, "the 1 answer");
      await button(page, "Go back").click();
      await fillGame(page, { day: game.day });
      await sendGame(page).click();
      await expect(gameForm(page)).toHaveCount(0);
      await expectGame(page, { ...typed, day: game.day });
      expect(await storedAnswers(game)).toBe("Marlowe no");
    },
  ]);
});

test("SCH-3 QUAL-1 'Go back' shows the start of the form, where the focus is, with everything that was typed", async ({ page }) => {
  await openEach(page, [
    async ({ page, marlowe, game }) => {
      // So that the form is taller than the screen.
      await page.setViewportSize({ width: 360, height: 480 });
      await saveAnswer(marlowe, game, NOT_COMING);
      await askToMove(page, "the 1 answer");
      // The question is where the form starts. With "Go back" at the top of the screen, that is above it.
      // Edge moves the page along when the form comes back. Not every browser does.
      await page.addStyleTag({ content: "html { overflow-anchor: none } main { padding-bottom: 1000px }" });
      await expect(button(page, "Go back")).toBeEnabled();
      await settle(page);
      await button(page, "Go back").evaluate((back) => window.scrollBy(0, back.getBoundingClientRect().top - 5));
      await expect(main(page).getByText(/^Moving this game to another day/)).not.toBeInViewport();
      // `click` would move the page first.
      const { x, y } = (await button(page, "Go back").boundingBox())!;
      await page.mouse.click(x + 10, y + 10);
      await expectFilled(page, typed);
      await expect(gameField(page, "day")).toBeFocused();
      // The page can still move until the buttons can be pressed.
      await expect(sendGame(page)).toBeEnabled();
      await settle(page);
      const label = gameForm(page).getByText("Date", { exact: true });
      for (const one of [label, gameField(page, "day")]) await expect(one).toBeInViewport({ ratio: 1 });
      await expectFilled(page, typed);
    },
  ]);
});

test("SCH-3 moving from an old page asks about answers that came since, and never undoes a change from another tab", async ({
  page,
}) => {
  await openEach(page, [
    // Nobody had answered when the form was opened.
    async (setting) => {
      const { page, marlowe, team, game } = setting;
      await openForm(page);
      await fillGame(page, typed);
      await saveAnswer(marlowe, game, COMING);
      const before = await storedGames(team);
      await sendGame(page).click();
      await expectAsked(page, "the 1 answer");
      expect(await storedGames(team)).toBe(before);
      expect(await storedAnswers(game)).toBe("Marlowe fill");
      await button(page, YES_MOVE).click();
      await expectMoved(setting);
    },
    async ({ page, juniper, marlowe, team, game }) => {
      await saveAnswer(marlowe, game, COMING);
      await askToMove(page, "the 1 answer");
      await newGame(juniper, team, { ...game, notes: "Bring both shirts." });
      const before = await storedGames(team);
      await button(page, YES_MOVE).click();
      await expect(told(page, GAME_CHANGED)).toBeVisible();
      expect(await storedGames(team)).toBe(before);
      expect(await storedAnswers(game)).toBe("Marlowe fill");
    },
    // After a lost answer to "yes", someone has answered for the new day already.
    async (setting) => {
      const { page, marlowe, game } = setting;
      await saveAnswer(marlowe, game, COMING);
      await askToMove(page, "the 1 answer");
      await loseNextAnswer(page);
      await button(page, YES_MOVE).click();
      await expect(told(page, /Check your connection|We got no answer/)).toBeVisible();
      expect(await storedAnswers(game), "it was moved").toBe("");
      await saveAnswer(marlowe, { ...game, day: typed.day }, NOT_COMING);
      await expect(button(page, YES_MOVE).or(sendGame(page)).first()).toBeEnabled();
      if (await button(page, YES_MOVE).isVisible()) await button(page, YES_MOVE).click();
      else await sendGame(page).click();
      await expect(gameForm(page)).toHaveCount(0);
      await expect(button(page, YES_MOVE)).toHaveCount(0);
      await expectGame(page, typed);
      expect(await storedAnswers(game)).toBe("Marlowe no");
    },
  ]);
});

test("SCH-1 SCH-3 'Add game' again with another date, after a lost answer, asks before it clears what someone has answered since", async ({
  page,
}) => {
  await openEach(page, [
    async ({ page, marlowe, team }) => {
      await page.goto(newGamePath(team));
      await fillGame(page, typed);
      await loseNextAnswer(page);
      await sendGame(page).click();
      await expect(told(page, MAYBE_ADDED)).toBeVisible();
      const id = await runAsOwner(
        `select id from public.games where team_id = '${team.id}' and location = 'New gym'`,
      );
      const added = { ...typed, id };
      await saveAnswer(marlowe, added, COMING);
      const before = await storedGames(team);

      const moved = { ...typed, day: dayIn(26) };
      await fillGame(page, { day: moved.day });
      await sendGame(page).click();
      await expectAsked(page, "the 1 answer");
      await button(page, "Go back").click();
      await expect(button(page, YES_MOVE)).toHaveCount(0);
      await expectFilled(page, moved);
      expect(await storedGames(team), "nothing was saved").toBe(before);
      expect(await storedAnswers(added)).toBe("Marlowe fill");

      await sendGame(page).click();
      await expectAsked(page, "the 1 answer");
      await button(page, YES_MOVE).click();
      await expect(toForm(page, "Add another game")).toBeVisible();
      await expectGame(page, moved);
      expect(await storedAnswers(added)).toBe("");
      expect(await storedLocations(team), "it is still one game").toBe("Main gym, New gym");
    },
  ]);
});
