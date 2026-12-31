// An answer is only ever for the day that the page shows, also when the game moves while its
// page is open. See "An answer belongs to the day it was given for" in docs/design/schedule.md.
// A page that doesn't know about the move yet is in answers-form.spec.ts.
import { expect, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { loseNextAnswer, loseNextForm, withBreakableDatabase } from "./breaking";
import {
  answerField,
  answerForm,
  CANT_COME,
  COMING,
  dayIn,
  expectAnswerFilled,
  expectClosed,
  expectGame,
  expectOwnAnswer,
  expectSaidBeside,
  FILL,
  fillAnswer,
  fillGame,
  gameForm,
  gamePath,
  HAS_MOVED,
  IS_COMING,
  moveGame,
  newGame,
  NOT_COMING,
  NOW_CLOSED,
  openEach,
  openForm,
  saveAnswer,
  sendAnswer,
  sendGame,
  startIn,
  storedAnswers,
  YES_MOVE,
  type Answer,
  type Game,
  type Setting,
} from "./games";
import { button, comeBack, settle, test, told } from "./pickup";
import { accountsSettings, accountsSite } from "./sites";
import { joinTeam, newTeam } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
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

for (const { what, start, chosen, stored } of [
  { what: "nothing was chosen", start: "untouched", chosen: mine, stored: "Marlowe setter libero" },
  { what: "'I'm coming' was chosen", start: "filled in", chosen: mine, stored: "Marlowe setter libero" },
  { what: "'I can't come' was chosen", start: "filled in", chosen: NOT_COMING, stored: "Marlowe no" },
  { what: "'Change my answer' was open", start: "changing", chosen: mine, stored: "Marlowe setter libero" },
] as const) {
  test(`SCH-3 PREF-4 after coming back to a page whose game has moved, the first 'Save' is for the new day, when ${what}`, async ({
    page,
  }) => {
    await openEach(
      page,
      [
        async (setting) => {
          const { page, marlowe, game } = setting;
          if (start === "filled in") await fillAnswer(page, chosen);
          if (start === "changing") {
            await saveAnswer(marlowe, game, chosen);
            await page.reload();
            await changeAnswer(page);
          }
          const moved = await moveAndComeBack(setting, 25);
          if (start === "untouched") {
            await expectAnswerFilled(page, null);
            await fillAnswer(page, chosen);
            await expect(told(page, HAS_MOVED)).toHaveCount(0);
          } else {
            await expectTold(setting, chosen);
          }
          await saveFor(setting, moved, chosen, stored);
        },
      ],
      "Marlowe",
    );
  });
}

test("SCH-3 PREF-4 a choice made before the page's scripts have loaded counts too when the game moves", async ({
  page,
}) => {
  await openEach(
    page,
    [COMING, NOT_COMING].map((chosen) => async (setting) => {
      const { page, game } = setting;
      let load = () => {};
      const isTime = new Promise<void>((resolve) => (load = resolve));
      await page.route("**/*.js*", async (route) => {
        await isTime;
        await route.fallback();
      });
      await page.reload({ waitUntil: "commit" });
      await answerField(page, chosen.isComing ? IS_COMING : CANT_COME).check();
      await expect(answerField(page, "First choice"), "no script has run").toBeHidden();
      load();
      await page.waitForLoadState();
      if (chosen.isComing) await expect(answerField(page, "First choice")).toBeVisible();
      await expect(sendAnswer(page)).toBeEnabled();
      // The scripts can take a moment to start after they have loaded.
      await settle(page);
      const moved = await moveAndComeBack(setting, 25);
      await expect(told(page, HAS_MOVED)).toBeVisible();
      await expect(answerField(page, chosen.isComing ? IS_COMING : CANT_COME)).toBeChecked();
      expect(await storedAnswers(game)).toBe("");
      await fillAnswer(page, chosen);
      await saveFor(setting, moved, chosen, chosen.isComing ? "Marlowe fill" : "Marlowe no");
    }),
    "Marlowe",
  );
});

test("SCH-3 PREF-4 the page notices each time that the game moves to another day, but not another time", async ({
  page,
}) => {
  await openEach(
    page,
    [
      async (setting) => {
        const { page } = setting;
        await moveAndComeBack(setting, 25);
        await moveAndComeBack(setting, 26);
        await expect(told(page, HAS_MOVED)).toHaveCount(0);
        // Only this, without a position.
        await answerField(page, IS_COMING).check();
        await moveAndComeBack(setting, 27);
        await expect(told(page, HAS_MOVED)).toBeVisible();
        await expect(answerField(page, IS_COMING)).toBeChecked();
        await fillAnswer(page, mine);
        const moved = await moveAndComeBack(setting, 28);
        await expectTold(setting, mine);
        await saveFor(setting, moved, mine, "Marlowe setter libero");
      },
      async (setting) => {
        const { page, juniper, team, game } = setting;
        await fillAnswer(page, mine);
        const later = await newGame(juniper, team, { ...game, time: "20:15" });
        await comeBack(page, "Back");
        await expectGame(page, later);
        await expectAnswerFilled(page, mine);
        await expect(told(page, HAS_MOVED)).toHaveCount(0);
        await saveFor(setting, later, mine, "Marlowe setter libero");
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

test("SCH-3 PREF-4 a game that moves back while an answer is refused, and then away again, is noticed each time", async ({
  page,
}, testInfo) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const game = await newGame(juniper, team);
  const setting: Setting = { page, juniper, marlowe, team, game };
  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, _setLink, _address, beforeCalls) => {
      await putSession(page.context(), marlowe.session);
      await page.goto(site + gamePath(team, game.id));
      await fillAnswer(page, mine);
      await move(setting, 25);
      // After the answer was refused, and before the site reads the game for the new page.
      let isAnswered = false;
      let hasMovedBack = false;
      beforeCalls(async (name) => {
        if (name === "save_answer") isAnswered = true;
        if (name !== "get_game" || !isAnswered || hasMovedBack) return;
        hasMovedBack = true;
        await move(setting, 20);
      });
      await sendAnswer(page).click();
      await expectTold(setting, mine);
      expect(hasMovedBack).toBe(true);
      await expectGame(page, game);

      // A mistake takes the place of the message.
      const second = answerField(page, "Second choice");
      await second.selectOption({ index: 0 });
      await sendAnswer(page).click();
      await expectSaidBeside(second, "Choose a second position, or Fill.");
      await expect(told(page, HAS_MOVED)).toHaveCount(0);

      const moved = await moveAndComeBack(setting, 26);
      await expect(told(page, HAS_MOVED)).toBeVisible();
      await second.selectOption({ label: FILL });
      const chosen: Answer = { isComing: true, first: "Setter", second: FILL };
      await saveFor(setting, moved, chosen, "Marlowe setter fill");
    },
    accountsSettings,
  );
});

test("SCH-3 PREF-4 when a move clears an answer that was just saved, before the page shows it, the page says so, and again at the next move", async ({
  page,
}, testInfo) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, _setLink, _address, beforeCalls) => {
      await putSession(page.context(), marlowe.session);
      for (const hadAnswer of [false, true]) {
        const game = await newGame(juniper, team);
        const setting: Setting = { page, juniper, marlowe, team, game };
        if (hadAnswer) await saveAnswer(marlowe, game, NOT_COMING);
        await page.goto(site + gamePath(team, game.id));
        if (hadAnswer) await changeAnswer(page);
        await fillAnswer(page, mine);
        // After the answer was saved, and before the site reads the game for the new page.
        let isAnswered = false;
        let cleared = "";
        beforeCalls(async (name) => {
          if (name === "save_answer") isAnswered = true;
          if (name !== "get_game" || !isAnswered || cleared) return;
          cleared = await storedAnswers(game);
          await move(setting, 25);
        });
        await sendAnswer(page).click();
        await expectGame(page, { ...game, day: dayIn(25) });
        expect(cleared, "it was saved first").toBe("Marlowe setter libero");
        await expectTold(setting, mine);

        // A mistake takes the place of the message, until the next move.
        const second = answerField(page, "Second choice");
        await second.selectOption({ index: 0 });
        await sendAnswer(page).click();
        await expectSaidBeside(second, "Choose a second position, or Fill.");
        await expect(told(page, HAS_MOVED)).toHaveCount(0);
        const moved = await moveAndComeBack(setting, 26);
        await expect(told(page, HAS_MOVED)).toBeVisible();
        await second.selectOption({ label: "Libero" });
        await saveFor(setting, moved, mine, "Marlowe setter libero");
      }
    },
    accountsSettings,
  );
});

for (const wasTooLate of [false, true]) {
  const what = wasTooLate ? "'Save' came too late" : "the page showed that answers are closed";
  test(`SCH-3 PREF-4 LOCK-1 a game that moves to a new day after ${what} starts with a new form`, async ({
    page,
  }) => {
    /** Until the page shows the form for the new day. */
    const start = async (setting: Setting) => {
      const { page, game } = setting;
      await fillAnswer(page, mine);
      await startIn(60, game);
      if (wasTooLate) await sendAnswer(page).click();
      else await comeBack(page, "Back");
      await expectClosed(page);
      await expect(told(page, NOW_CLOSED)).toHaveCount(wasTooLate ? 1 : 0);
      const moved = await moveAndComeBack(setting, 25);
      await expectNew(page);
      return moved;
    };
    const expectNew = async (page: Page) => {
      await expectAnswerFilled(page, null);
      await expect(told(page, HAS_MOVED)).toHaveCount(0);
      await expect(told(page, NOW_CLOSED)).toHaveCount(0);
    };
    await openEach(
      page,
      [
        async (setting) => {
          await start(setting);
          const moved = await moveAndComeBack(setting, 26);
          await expectNew(setting.page);
          await fillAnswer(setting.page, mine);
          await saveFor(setting, moved, mine, "Marlowe setter libero");
        },
        async (setting) => {
          const { page, marlowe } = setting;
          const moved = await start(setting);
          // On another device.
          await saveAnswer(marlowe, moved, mine);
          await comeBack(page, "Back");
          await expectOwnAnswer(page, mine);
        },
        // When the new day closes too, that says nothing about the answer that was saved.
        async (setting) => {
          const { page, game } = setting;
          const moved = await start(setting);
          await fillAnswer(page, mine);
          await saveFor(setting, moved, mine, "Marlowe setter libero");
          await startIn(60, game);
          await comeBack(page, "Back");
          await expectClosed(page);
          await expectOwnAnswer(page, mine);
          await expect(told(page, NOW_CLOSED)).toHaveCount(0);
        },
      ],
      "Marlowe",
    );
  });
}

test("SCH-3 PREF-4 after an answer got lost and the game moved, the page says so, and the next 'Save' is for the new day", async ({
  page,
}) => {
  await openEach(
    page,
    [loseNextForm, loseNextAnswer].map((loseNext) => async (setting) => {
      const { page, game } = setting;
      await fillAnswer(page, mine);
      await loseNext(page);
      await sendAnswer(page).click();
      await expect(told(page, "Check your connection")).toBeVisible();
      expect(await storedAnswers(game)).toBe(
        loseNext === loseNextForm ? "" : "Marlowe setter libero",
      );
      const moved = await moveAndComeBack(setting, 25);
      await expectTold(setting, mine);
      await saveFor(setting, moved, mine, "Marlowe setter libero");
    }),
    "Marlowe",
  );
});
