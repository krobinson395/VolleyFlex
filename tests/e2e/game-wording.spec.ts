// The pages of a game talk about the lineup, and never about answers closing. See "Decisions" in
// docs/design/lineups.md. What they do say at each moment is checked with each feature.
import { expect } from "@playwright/test";
import {
  answerForm,
  cancelGame,
  CAPTAIN_MAKES,
  closing,
  COMING,
  dayIn,
  expectNoOldWords,
  fillAnswer,
  gameForm,
  gamePath,
  newGame,
  newGamePath,
  NOT_COMING,
  NOW_CLOSED,
  openForm,
  saveAnswer,
  sendAnswer,
  startIn,
  tabPath,
} from "./games";
import { closedGame, lockGame, nextGame, NOT_PLAYING, REASONS, TOO_FEW, WAITING, withLockingSite } from "./lineups";
import { button, main, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

test("LOCK-1 LOCK-8 SCH-1 no page of a game and none of its forms says that answers close or are closed", async ({
  page,
  newPerson,
}, testInfo) => {
  const { juniper, marlowe, team, game: waiting } = await closedGame({
    Juniper: COMING, Marlowe: COMING, Aster: null, Bramble: null, Clover: null, Dahlia: null,
  });
  const five = { Juniper: COMING, Aster: COMING, Bramble: COMING, Clover: COMING, Dahlia: COMING };
  const [open, late, locked, tooFew, started, cancelled] = await Promise.all([
    newGame(juniper, team, { day: dayIn(5) }),
    newGame(juniper, team, { day: dayIn(6) }),
    nextGame(juniper, team, five),
    nextGame(juniper, team, { Juniper: COMING, Marlowe: NOT_COMING }),
    newGame(juniper, team, { day: dayIn(8) }),
    newGame(juniper, team, { day: dayIn(7) }),
  ]);
  await saveAnswer(marlowe, open, COMING);
  await lockGame(locked, { Juniper: "setter", Aster: "outside", Bramble: "outside", Clover: "middle", Dahlia: "middle" });
  await lockGame(tooFew);
  await startIn(-1, started);
  await cancelGame(juniper, cancelled);
  const captain = await newPerson();
  await openAs(page, marlowe, "/account");
  await openAs(captain, juniper, "/account");

  /** What a page must show first, so that the check can't pass on an empty or a wrong page. */
  const check = async (path: string, shows: string, people = [page, captain]) => {
    for (const one of people) {
      await one.goto(path);
      await expect(main(one)).toContainText(shows, { useInnerText: true });
      await expectNoOldWords(one, `${path} for ${one === page ? "a player" : "the captain"}`);
    }
  };
  await check(gamePath(team, open.id), closing(open));
  await button(page, "Change my answer").click();
  await expect(answerForm(page)).toBeVisible();
  await expectNoOldWords(page, "the form to answer");
  await openForm(captain);
  await expect(gameForm(captain)).toBeVisible();
  await expectNoOldWords(captain, "the form to change a game");
  await check(newGamePath(team), "The lineup is generated at 8:00 AM that day", [captain]);

  await page.goto(gamePath(team, late.id));
  await fillAnswer(page, COMING);
  await startIn(60, late);
  await sendAnswer(page).click();
  await expect(told(page, NOW_CLOSED)).toBeVisible();
  await expectNoOldWords(page, "after an answer that came too late");

  await check(gamePath(team, waiting.id), CAPTAIN_MAKES);
  await check(gamePath(team, locked.id), REASONS.noAnswer, [page]);
  await expect(main(page)).toContainText(NOT_PLAYING);
  await check(gamePath(team, locked.id), "You're playing Setter", [captain]);
  await check(gamePath(team, tooFew.id), TOO_FEW.one);
  await check(gamePath(team, started.id), "You didn't answer");
  await check(gamePath(team, cancelled.id), "Cancelled");
  await check(tabPath(team, "Schedule"), "No lineup");
  await check("/account", team.name);
  await withLockingSite(testInfo.parallelIndex, [waiting], async (site) => {
    await openAs(page, marlowe, site + gamePath(team, waiting.id));
    await openAs(captain, juniper, site + gamePath(team, waiting.id));
    for (const one of [page, captain]) {
      await expect(main(one)).toContainText(WAITING, { useInnerText: true });
      await expectNoOldWords(one, "while the lineup is being generated");
    }
  });
});
