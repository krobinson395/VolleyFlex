// The form for a player's own answer: mistakes, what it starts with, lost answers, and things
// that changed since the page was opened. See "Answering, in part 2" in docs/design/schedule.md.
// What the database refuses is in supabase/tests/answers.test.sql.
import { expect, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { loseNextAnswer, loseNextForm, openWithClock } from "./breaking";
import {
  answer,
  answerField,
  answerForm,
  cancelGame,
  CANT_COME,
  dayIn,
  expectAnswerFilled,
  expectClosed,
  expectFilled,
  expectGame,
  expectLists,
  expectOwnAnswer,
  expectSaidBeside,
  FILL,
  fillAnswer,
  fillGame,
  GAME_UNAVAILABLE,
  gamePath,
  HAS_MOVED,
  IS_COMING,
  newGame,
  NOT_COMING,
  NOW_CLOSED,
  openEach,
  openForm,
  saveAnswer,
  sendAnswer,
  startIn,
  storedAnswers,
  WILLING,
  type Answer,
  type Setting,
} from "./games";
import { button, comeBack, expectFocusKept, field, main, runAsOwner, tabTo, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, deleteTeam, handOver, joinTeam, leaveTeam, newTeam, openAs, removePlayer } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const SUBS_NOTE = "There are only subs in a game with 8 or more players.";
const mine: Answer = { isComing: true, first: "Setter", second: "Libero" };
const other: Answer = { isComing: true, first: "Middle", second: FILL };

/** Opens the form for changing an answer. */
async function changeAnswer(page: Page) {
  await button(page, "Change my answer").click();
  await expect(answerForm(page)).toBeVisible();
}

test("PREF-1 PREF-2 the form says what is missing, and asks for a second choice unless the first is Fill", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await openAs(page, juniper, gamePath(team, game.id));
  await expect(answerForm(page)).toContainText("Are you coming?");
  await expect(button(page, "Cancel")).toHaveCount(0);
  await expectAnswerFilled(page, null);
  await sendAnswer(page).click();
  await expect(answerForm(page)).toContainText("Choose whether you're coming.");
  await expectFocusKept(page);

  const [first, second] = [answerField(page, "First choice"), answerField(page, "Second choice")];
  await answerField(page, IS_COMING).check();
  await expect(first).toHaveValue("");
  await sendAnswer(page).click();
  await expectSaidBeside(first, "Choose a position, or Fill.");
  await expect(answerForm(page)).not.toContainText("Choose whether you're coming.");
  await first.selectOption({ label: "Setter" });
  await sendAnswer(page).click();
  await expectSaidBeside(second, "Choose a second position, or Fill.");
  await expect(first).not.toHaveAttribute("aria-invalid", "true");
  const options = await second.locator("option").allInnerTexts();
  expect(options.slice(1), "every choice but the first one").toEqual(["Outside", "Middle", "Opposite", "Libero", FILL]);

  // The form doesn't offer the same one twice, but something else could send it.
  await second.selectOption({ label: "Outside" });
  await page.route("**", (route) => {
    const body = route.request().postData();
    if (!body?.includes("outside")) return route.fallback();
    return route.continue({ postData: body.replace("outside", "setter") });
  });
  await sendAnswer(page).click();
  await expectSaidBeside(second, "Choose something different from your first choice.");
  expect(await storedAnswers(game), "nothing was saved").toBe("");
  await expectAnswerFilled(page, { isComing: true, first: "Setter", second: "Outside" });

  // What was chosen comes back after looking at the other possibilities.
  await answerField(page, CANT_COME).check();
  await expect(first).toBeHidden();
  await expect(second).toBeHidden();
  await answerField(page, IS_COMING).check();
  await expectAnswerFilled(page, { isComing: true, first: "Setter", second: "Outside" });
  await first.selectOption({ label: FILL });
  await expect(second).toBeHidden();
  await sendAnswer(page).click();
  await expectOwnAnswer(page, { isComing: true, first: FILL });
  await expect(main(page)).not.toContainText("Outside");
  expect(await storedAnswers(game)).toBe("Juniper fill");
});

test("PREF-1 PREF-2 PREF-4 the form starts with the last choices on this team, but never with who is coming", async ({
  page,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const [team, others] = [await newTeam(juniper), await newTeam(marlowe, "Herons")];
  await joinTeam(marlowe, team.code);
  const [first, second, third] = await Promise.all(
    [5, 6, 7].map((days) => newGame(juniper, team, { day: dayIn(days) })),
  );
  await saveAnswer(marlowe, await newGame(marlowe, others), { isComing: true, first: "Opposite", second: "Outside" });
  // The captain's choices are nobody else's.
  await saveAnswer(juniper, first, { isComing: true, first: "Outside", second: "Opposite" });
  await openAs(page, marlowe, gamePath(team, first.id));
  await expectAnswerFilled(page, null);
  await answerField(page, IS_COMING).check();
  await expect(answerField(page, "First choice")).toHaveValue("");
  await answer(page, mine);

  await page.goto(gamePath(team, second.id));
  await expectAnswerFilled(page, null);
  await answerField(page, IS_COMING).check();
  await expectAnswerFilled(page, mine);
  await answerField(page, CANT_COME).check();
  await sendAnswer(page).click();
  await expectOwnAnswer(page, NOT_COMING);
  expect(await storedAnswers(second), "none of the choices went along").toBe("Marlowe no");

  // Changing "I can't come" starts with it, and with the last choices as for a new answer.
  await changeAnswer(page);
  await expectAnswerFilled(page, NOT_COMING);
  await answerField(page, IS_COMING).check();
  await expectAnswerFilled(page, mine);
  await fillAnswer(page, other);
  await button(page, "Cancel").click();
  await expectOwnAnswer(page, NOT_COMING);
  expect(await storedAnswers(second)).toBe("Marlowe no");
  await changeAnswer(page);
  await expectAnswerFilled(page, NOT_COMING);
  await answer(page, { isComing: true, first: FILL });
  await changeAnswer(page);
  await expectAnswerFilled(page, { isComing: true, first: FILL });
  await answer(page, other);

  // The first answer is older now, and it is the one that counts for its own game.
  await page.goto(gamePath(team, first.id));
  await expectOwnAnswer(page, mine);
  await changeAnswer(page);
  await expectAnswerFilled(page, mine);
  await page.goto(gamePath(team, third.id));
  await answerField(page, IS_COMING).check();
  await expectAnswerFilled(page, other);
});

test("PREF-3 PREF-5 only a team with more than 7 players is asked about being a sub, and only the captain sees who is willing", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe, clover] = await Promise.all(["Juniper", "Marlowe", "Clover"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await joinTeam(clover, team.code);
  await addTeammates(team, 4);
  const [game, next] = await Promise.all([20, 21].map((days) => newGame(juniper, team, { day: dayIn(days) })));
  const path = gamePath(team, game.id);
  await openAs(page, marlowe, path);
  await fillAnswer(page, mine);
  await expectAnswerFilled(page, mine);
  await expect(answerForm(page)).not.toContainText(SUBS_NOTE);

  // An eighth player joins, who then leaves again while the form is open.
  await addTeammates(team, 1, "Eighth");
  await page.reload();
  await answerField(page, IS_COMING).check();
  await expect(answerForm(page)).toContainText(SUBS_NOTE);
  await expect(answerField(page, WILLING)).not.toBeChecked();
  await fillAnswer(page, { ...mine, sub: true });
  await removePlayer(juniper, team, "Eighth 1");
  await sendAnswer(page).click();
  await expectOwnAnswer(page, mine);
  await expect(main(page)).not.toContainText("Willing to be a sub");
  expect(await storedAnswers(game)).toBe("Marlowe setter libero");

  await addTeammates(team, 1, "Eighth");
  await page.reload();
  await changeAnswer(page);
  await expectAnswerFilled(page, { ...mine, sub: false });
  await answer(page, { ...mine, sub: true });
  await expect(main(page)).toContainText("Willing to be a sub");
  expect(await storedAnswers(game)).toBe("Marlowe setter libero sub");
  // It counts as one of the last choices.
  await page.goto(gamePath(team, next.id));
  await expect(answerField(page, WILLING)).toBeHidden();
  await answerField(page, IS_COMING).check();
  await expectAnswerFilled(page, { ...mine, sub: true });

  const [captain, teammate] = [await newPerson(), await newPerson()];
  await openAs(captain, juniper, path);
  await openAs(teammate, clover, path);
  await expect(main(captain)).toContainText("Marlowe Setter, then Libero Willing to be a sub", { useInnerText: true });
  await expect(main(captain)).toContainText("No answer yet (7)");
  await expect(main(teammate)).toContainText("Coming (1)");
  await expect(main(teammate)).not.toContainText(/Setter|Willing to be a sub/, { useInnerText: true });

  await removePlayer(juniper, team, "Eighth 1");
  await captain.reload();
  await page.goto(path);
  await expect(main(captain)).toContainText("Marlowe Setter, then Libero", { useInnerText: true });
  await expectOwnAnswer(page, mine);
  for (const one of [captain, page]) await expect(main(one)).not.toContainText("Willing to be a sub");
});

test("PREF-4 SCH-3 SCH-4 TEAM-5 an answer from an old page isn't saved, and the page shows how things are now", async ({
  page,
}) => {
  const isAlreadyThere = async ({ page, marlowe, game }: Setting) => {
    await saveAnswer(marlowe, game, other);
    await page.reload();
    await changeAnswer(page);
  };
  const closes = async (setting: Setting) => {
    const { page, game } = setting;
    await fillAnswer(page, mine);
    await runAsOwner(`update public.games set answers_close_at = now() where id = '${game.id}'`);
    await sendAnswer(page).click();
    await expect(told(page, NOW_CLOSED)).toBeVisible();
    await expect(answerForm(page)).toHaveCount(0);
    await expectClosed(page);
  };
  await openEach(
    page,
    [
      async (setting) => {
        await closes(setting);
        await expect(main(setting.page)).toContainText("You didn't answer");
        await expect(main(setting.page)).toContainText("No answer (2)");
        expect(await storedAnswers(setting.game)).toBe("");
      },
      async (setting) => {
        await isAlreadyThere(setting);
        await closes(setting);
        await expectOwnAnswer(setting.page, other);
        await expect(button(setting.page, "Change my answer")).toHaveCount(0);
        expect(await storedAnswers(setting.game)).toBe("Marlowe middle fill");
      },
      // To another day, with and without an answer that was there.
      ...[true, false].map((hadAnswer) => async (setting: Setting) => {
        const { page, juniper, team, game } = setting;
        if (hadAnswer) await isAlreadyThere(setting);
        await fillAnswer(page, mine);
        const moved = { ...game, day: dayIn(25) };
        // As after "Yes, move it".
        await runAsOwner(`delete from public.game_answers where game_id = '${game.id}'`);
        await newGame(juniper, team, moved);
        await sendAnswer(page).click();
        await expect(told(page, HAS_MOVED)).toBeVisible();
        await expectGame(page, moved);
        await expectAnswerFilled(page, mine);
        expect(await storedAnswers(game)).toBe("");
        await sendAnswer(page).click();
        await expectOwnAnswer(page, mine);
        await expect(told(page, HAS_MOVED)).toHaveCount(0);
        expect(await storedAnswers(game)).toBe("Marlowe setter libero");
      }),
      // Another time on the same day is no other day.
      async ({ page, juniper, team, game }) => {
        await fillAnswer(page, mine);
        await newGame(juniper, team, { ...game, time: "18:15" });
        await sendAnswer(page).click();
        await expectOwnAnswer(page, mine);
        await expectGame(page, { ...game, time: "18:15" });
      },
      async ({ page, juniper, game }) => {
        await fillAnswer(page, mine);
        await cancelGame(juniper, game);
        await sendAnswer(page).click();
        await expect(main(page)).toContainText("Cancelled");
        await expect(answerForm(page)).toHaveCount(0);
        await expect(main(page)).toContainText("You didn't answer");
        await expect(main(page).getByRole("alert")).toHaveCount(0);
        expect(await storedAnswers(game)).toBe("");
      },
      ...[
        ({ juniper, team }: Setting) => removePlayer(juniper, team, "Marlowe"),
        ({ marlowe, team }: Setting) => leaveTeam(marlowe, team),
        ({ juniper, team }: Setting) => deleteTeam(juniper, team),
      ].map((goes) => async (setting: Setting) => {
        const { page, game } = setting;
        await fillAnswer(page, mine);
        await goes(setting);
        await sendAnswer(page).click();
        await expect(main(page)).toContainText(GAME_UNAVAILABLE);
        await expect(main(page)).not.toContainText(/Main gym|Juniper/);
        await expect(main(page).getByRole("alert")).toHaveCount(0);
        expect(await storedAnswers(game)).toBe("");
      }),
      // Someone who became the captain in the meantime is still a player.
      async ({ page, juniper, team, game }) => {
        await fillAnswer(page, mine);
        await handOver(juniper, team, "Marlowe");
        await sendAnswer(page).click();
        await expectOwnAnswer(page, mine);
        await expectLists(page, [
          ["Coming", ["Marlowe You Setter, then Libero"]],
          ["No answer yet", ["Juniper"]],
        ]);
        expect(await storedAnswers(game)).toBe("Marlowe setter libero");
      },
    ],
    "Marlowe",
  );
});

test("PREF-4 when an answer gets lost or there is no connection, trying again is safe and keeps what was chosen", async ({
  page,
}) => {
  const fails = async (page: Page) => {
    await sendAnswer(page).click();
    await expect(told(page, "Check your connection")).toBeVisible();
    await expect(sendAnswer(page)).toBeEnabled();
  };
  await openEach(
    page,
    [
      async ({ page, game }) => {
        await fillAnswer(page, mine);
        await loseNextAnswer(page);
        await fails(page);
        expect(await storedAnswers(game), "it was saved").toBe("Marlowe setter libero");
        await expectAnswerFilled(page, mine);
        await sendAnswer(page).click();
        await expectOwnAnswer(page, mine);
        expect(await storedAnswers(game)).toBe("Marlowe setter libero");
      },
      async ({ page, game }) => {
        await fillAnswer(page, mine);
        await loseNextAnswer(page);
        await fails(page);
        await answer(page, NOT_COMING);
        expect(await storedAnswers(game)).toBe("Marlowe no");
      },
      async ({ page, game }) => {
        await fillAnswer(page, mine);
        await loseNextForm(page);
        await fails(page);
        expect(await storedAnswers(game), "it never arrived").toBe("");
        await sendAnswer(page).click();
        await expectOwnAnswer(page, mine);
        expect(await storedAnswers(game)).toBe("Marlowe setter libero");
      },
      // Giving up shows what was saved.
      async ({ page, marlowe, game }) => {
        await saveAnswer(marlowe, game, NOT_COMING);
        await page.reload();
        await changeAnswer(page);
        await fillAnswer(page, other);
        await loseNextAnswer(page);
        await fails(page);
        await button(page, "Cancel").click();
        await expectOwnAnswer(page, other);
      },
    ],
    "Marlowe",
  );
});

test("PREF-1 QUAL-3 the form saves nothing for someone who signed in after it was opened", async ({
  page,
  context,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const game = await newGame(juniper, team);
  await openAs(page, marlowe, gamePath(team, game.id));
  await fillAnswer(page, mine);
  for (const { someoneElse, message } of [
    { someoneElse: null, message: "You're not signed in anymore." },
    { someoneElse: juniper, message: "Someone else has signed in since you opened this page" },
  ]) {
    await context.clearCookies({ name: /^sb-/ });
    if (someoneElse) await putSession(context, someoneElse.session);
    await sendAnswer(page).click();
    await expect(told(page, message)).toBeVisible();
    await expectAnswerFilled(page, mine);
    expect(await storedAnswers(game)).toBe("");
  }
  await putSession(context, marlowe.session);
  await sendAnswer(page).click();
  await expectOwnAnswer(page, mine);
});

test("PREF-1 PREF-4 coming back with Back shows who has answered since, and keeps what was chosen in an open form", async ({
  page,
}) => {
  await openEach(page, [
    async ({ page, juniper, marlowe, team, game }) => {
      await fillAnswer(page, mine);
      await openForm(page);
      await fillGame(page, { location: "New gym" });
      await saveAnswer(marlowe, game, other);
      await comeBack(page, "Back");
      await expectLists(page, [
        ["Coming", ["Marlowe Middle, then Fill (any position)"]],
        ["No answer yet", ["Juniper You"]],
      ]);
      await expectAnswerFilled(page, mine);
      await expectFilled(page, { location: "New gym" });
      // Answering doesn't close the form for the game, or change what was typed there.
      await answer(page, mine);
      await expectFilled(page, { location: "New gym" });
      // On another phone.
      await saveAnswer(juniper, game, NOT_COMING);
      await newGame(juniper, team, { ...game, notes: "Side door" });
      await comeBack(page, "Back");
      await expectOwnAnswer(page, NOT_COMING);
    },
  ]);
});

test("PREF-1 PREF-4 on two phones, the answer that was saved last counts", async ({ page, newPerson }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  const phone = await newPerson();
  await openAs(page, juniper, gamePath(team, game.id));
  await openAs(phone, juniper, gamePath(team, game.id));
  await fillAnswer(page, mine);
  await answer(phone, NOT_COMING);
  await answer(page, mine);
  expect(await storedAnswers(game)).toBe("Juniper setter libero");
  await changeAnswer(phone);
  await answer(phone, { isComing: true, first: FILL });
  expect(await storedAnswers(game)).toBe("Juniper fill");
});

test("PREF-1 PREF-2 QUAL-2 answering and changing an answer work with the keyboard alone", async ({ page, context }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await addTeammates(team, 7);
  const game = await newGame(juniper, team);
  await putSession(context, juniper.session);
  await openWithClock(page, gamePath(team, game.id), answerForm(page));
  await expect(sendAnswer(page)).toBeEnabled();
  await page.clock.runFor(1000);
  await tabTo(page, answerField(page, IS_COMING));
  await page.keyboard.press("Space");
  await expect(answerField(page, IS_COMING)).toBeChecked();
  await tabTo(page, field(page, "First choice"));
  await page.keyboard.type("Lib");
  await tabTo(page, field(page, "Second choice"));
  await page.keyboard.type("Set");
  await tabTo(page, answerField(page, WILLING));
  await page.keyboard.press("Space");
  await tabTo(page, sendAnswer(page));
  await page.keyboard.press("Enter");
  await expectOwnAnswer(page, { isComing: true, first: "Libero", second: "Setter" });
  await expectFocusKept(page);
  expect(await storedAnswers(game)).toBe("Juniper libero setter sub");

  await page.clock.runFor(1000);
  await tabTo(page, button(page, "Change my answer"));
  await page.keyboard.press("Enter");
  await expect(answerForm(page)).toBeVisible();
  await expect(main(page).locator(":focus")).toHaveCount(1);
  await tabTo(page, answerField(page, IS_COMING));
  await page.keyboard.press("ArrowDown");
  await expect(answerField(page, CANT_COME)).toBeChecked();
  await page.clock.runFor(1000);
  await page.keyboard.press("Enter");
  await expectOwnAnswer(page, NOT_COMING);
  await expectFocusKept(page);
  expect(await storedAnswers(game)).toBe("Juniper no");
  await page.clock.runFor(1000);
  await button(page, "Change my answer").press("Enter");
  await button(page, "Cancel").press("Enter");
  await expect(answerForm(page)).toHaveCount(0);
  await expectFocusKept(page);
});

test("PREF-4 LOCK-1 an answer after the game has started isn't saved, and the page says so", async ({
  page,
}) => {
  await openEach(
    page,
    [
      async ({ page, game }) => {
        await fillAnswer(page, mine);
        const now = await startIn(-1, game);
        await sendAnswer(page).click();
        await expect(told(page, NOW_CLOSED)).toBeVisible();
        await expect(answerForm(page)).toHaveCount(0);
        await expectGame(page, now);
        expect(await storedAnswers(game)).toBe("");
      },
    ],
    "Marlowe",
  );
});
