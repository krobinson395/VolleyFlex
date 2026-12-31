// How the pages for answers look in each of their states, on a phone, with a full team of
// people with long names.
import { expect, type Page } from "@playwright/test";
import { newAccount } from "./accounts";
import {
  answerField,
  answerForm,
  answerForOthers,
  backToTeam,
  cancelGame,
  dayIn,
  expectOwnAnswer,
  fillAnswer,
  fillGame,
  FILL,
  gamePath,
  IS_COMING,
  moveTeam,
  movingQuestion,
  newGame,
  NOT_COMING,
  openForm,
  PHOENIX,
  saveAnswer,
  sendAnswer,
  sendGame,
  startIn,
  tabPath,
  WILLING,
  type Answer,
  type Game,
} from "./games";
import { button, expectFitsLargeText, expectScreenPasses, main, runAsOwner, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, joinTeam, newTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "One column at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

// As long as they can be, with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";
const longest: Answer = { isComing: true, first: "Opposite", second: FILL, sub: true };

for (const colorScheme of ["light", "dark"] as const) {
  /** Prepares a page, and what checks the screen that it shows. */
  const start = async (page: Page) => {
    // Buttons that just appeared wait for half a second. This is quicker.
    await page.clock.install();
    const skipPause = () => page.clock.runFor(1000);
    const check = async (screen: string) => {
      await skipPause();
      await expectScreenPasses(page, colorScheme, screen);
      if (colorScheme === "light") await expectFitsLargeText(page, screen);
    };
    return { skipPause, check };
  };

  /** A full team with a game on each of these days, that everyone but the player has answered for. */
  const fullTeam = async (...days: number[]) => {
    const [captain, player] = await Promise.all([longName, "Marlowe"].map(newAccount));
    const team = await newTeam(captain, longName);
    await joinTeam(player, team.code);
    await addTeammates(team, 12, longName);
    const games = await Promise.all(
      days.map((day) => newGame(captain, team, { day: dayIn(day), location: longName.repeat(2), opponent: longName })),
    );
    for (const one of games) {
      await saveAnswer(captain, one, NOT_COMING);
      await answerForOthers(one, longest);
      await runAsOwner(`delete from public.game_answers where game_id = '${one.id}' and user_id = '${player.id}'`);
    }
    return { captain, player, team, games };
  };
  const closeAnswers = ({ id }: Game) =>
    runAsOwner(`update public.games set answers_close_at = now() where id = '${id}'`);

  test(`PREF-1 PREF-2 PREF-3 PREF-5 QUAL-1 QUAL-2 the form for a new answer fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { skipPause, check } = await start(page);
    const { player, team, games: [game] } = await fullTeam(3);

    await openAs(page, player, gamePath(team, game.id));
    await expect(answerForm(page)).toBeVisible();
    await expect(backToTeam(page)).toBeVisible();
    await expect(main(page)).toContainText("Coming (12)");
    await check("The form for a new answer, and the lists");
    await sendAnswer(page).click();
    await expect(answerForm(page)).toContainText("Choose whether you're coming.");
    await check("The form without an answer");
    await answerField(page, IS_COMING).check();
    await expect(answerField(page, WILLING)).toBeVisible();
    await skipPause();
    await sendAnswer(page).click();
    await expect(answerForm(page)).toContainText("Choose a position, or Fill.");
    await check("The form with a mistake, and the question about subs");
    await fillAnswer(page, longest);
    await skipPause();
    await sendAnswer(page).click();
    await expectOwnAnswer(page, longest);
    await check("A saved answer");
  });

  test(`PREF-1 PREF-2 PREF-3 PREF-5 QUAL-1 QUAL-2 changing an answer, and coming too late for it, fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { check } = await start(page);
    const { player, team, games: [game, soon] } = await fullTeam(3, 5);
    await saveAnswer(player, game, longest);

    await openAs(page, player, gamePath(team, game.id));
    await button(page, "Change my answer").click();
    await expect(answerForm(page)).toBeVisible();
    await check("The form for changing an answer");
    await closeAnswers(game);
    await sendAnswer(page).click();
    await expect(told(page, "Answers for this game are closed.")).toBeVisible();
    await check("The page after an answer that came too late");
    await startIn(60, soon);
    await page.goto(gamePath(team, soon.id));
    await expect(main(page)).toContainText("You didn't answer");
    await check("The page of a game that takes no answers anymore, for a player who didn't answer");
  });

  test(`PREF-1 PREF-5 ACC-3 QUAL-1 QUAL-2 a player's schedule and dashboard with answers fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { check } = await start(page);
    const { player, team, games: [game] } = await fullTeam(3, 4, 5);
    await saveAnswer(player, game, longest);
    await closeAnswers(game);

    await openAs(page, player, tabPath(team, "Schedule"));
    await expect(main(page)).toContainText("13 coming");
    await expect(main(page)).toContainText("You haven't answered");
    await check("The schedule with answers, for a player");
    await page.goto("/account");
    await expect(main(page)).toContainText("Next game");
    await expect(main(page)).toContainText("You're coming");
    await check("The dashboard with a next game");
  });

  test(`PREF-5 SCH-3 ACC-3 QUAL-1 QUAL-2 a captain's pages with everyone's answers fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { skipPause, check } = await start(page);
    const { captain, player, team, games: [game, off] } = await fullTeam(3, 4);
    await saveAnswer(player, game, longest);
    await closeAnswers(game);

    await openAs(page, captain, gamePath(team, off.id));
    await expect(main(page)).toContainText(`Opposite, then ${FILL}`);
    await check("The page of a game with everyone's choices, for the captain");
    await skipPause();
    await openForm(page);
    await fillGame(page, { day: dayIn(9) });
    await skipPause();
    await sendGame(page).click();
    await expect(main(page)).toContainText(movingQuestion("all 13 answers"));
    await check("The question about clearing answers");
    // Now each next game also names its time zone.
    await moveTeam(captain, await newTeam(captain, "Herons"), PHOENIX);
    await page.goto("/account");
    await expect(main(page)).toContainText("No games coming up");
    await expect(main(page)).toContainText("Time zone: Mountain (Denver)");
    await check("The dashboard with a team that has no games");
    await cancelGame(captain, off);
    await page.goto(gamePath(team, off.id));
    await expect(main(page)).toContainText("No answer (1)");
    await check("The page of a cancelled game with answers, for the captain");
  });
}
