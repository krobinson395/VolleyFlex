// The captain generates a lineup before its time, and undoes that. See "Generate now, in part 3a" in
// docs/design/locking.md. What the database refuses, and when, is in
// supabase/tests/generate_early.test.sql, and the other wordings of the question are in
// tests/unit/accounts/generate-early.test.ts.
import { expect, type Page } from "@playwright/test";
import { newAccount } from "./accounts";
import { loseNextAnswer, loseNextForm } from "./breaking";
import { CHANGE, publishPlan, SEVEN, SEVEN_PLAN } from "./change-lineup";
import {
  answer,
  answerForOthers,
  cancelGame,
  expectGame,
  expectNoOldWords,
  expectOwnAnswer,
  gamePath,
  moveGame,
  newGame,
  NOT_COMING,
  saveAnswer,
  storedAnswers,
  addDays,
  type Answer,
} from "./games";
import {
  ask,
  earlyGame,
  generate,
  GENERATE,
  GO_BACK,
  MAYBE_WORKED,
  normalTime,
  NOTHING_GENERATED,
  NOTHING_UNDONE,
  says,
  storedTimes,
  storedVersion,
  TOO_FEW_BY_NOW,
  TOO_FEW_TO_GENERATE,
  TOO_LATE,
  undo,
  UNDO,
  YES_GENERATE,
  YES_UNDO,
} from "./generate-early";
import { expectLineup, expectPlace, NOT_PLAYING, openGame, REASONS, storedLineup, storedPlaces, type Setting } from "./lineups";
import { button, expectFitsLargeText, expectScreenPasses, main, runAsOwner, test, told, visibleText } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, newTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const openPage = (page: Page, { juniper, team, game }: Setting) => openAs(page, juniper, gamePath(team, game.id));
const isGone = async (page: Page, ...names: string[]) => {
  for (const name of names) await expect(button(page, name), name).toHaveCount(0);
};

test("LOCK-14 LOCK-15 LOCK-3 LOCK-10 PREF-4 the captain generates a lineup early and the team sees it, then undoes it, a player changes their answer, and the next lineup uses that", async ({
  page,
  newPerson,
}) => {
  const setting = await openGame({ ...SEVEN, Fern: null, Gorse: null });
  const { marlowe, team, game } = setting;
  const until = `The lineup is generated ${normalTime(game)}. You can answer until then.`;
  const captain = await newPerson();
  await openAs(page, marlowe, gamePath(team, game.id));
  await says(page, until);
  await isGone(page, GENERATE, UNDO);

  await openPage(captain, setting);
  await says(captain, until);
  await expect(button(captain, GENERATE)).toBeVisible();
  await isGone(captain, UNDO, CHANGE);
  const before = await visibleText(captain);
  await ask(captain, GENERATE);
  await says(
    captain,
    "Generate the lineup now? Your team sees it right away, and players can't change their answers anymore.",
    "7 players are coming. 2 haven't answered, and count as not coming.",
    `You can undo this until ${normalTime(game)}.`,
  );
  await button(captain, GO_BACK).click();
  await expect(button(captain, GENERATE)).toBeVisible();
  expect(await storedTimes(game)).toBe(`open until ${game.day} 08:00`);

  await generate(captain);
  await expectPlace(captain, "You're playing Setter", REASONS.first);
  await expect(button(captain, CHANGE)).toBeVisible();
  await isGone(captain, GENERATE);
  await page.reload();
  await expectPlace(page, "You're playing Outside", REASONS.first);
  await expectLineup(page, "Setter Juniper Outside Marlowe Aster Middle Bramble Clover Opposite Dahlia Libero Elder");
  await isGone(page, GENERATE, UNDO, CHANGE);

  await ask(captain, UNDO);
  await says(
    captain,
    "Undo this lineup? Your team won't see it anymore, and changes you made to it are lost.",
    `Everyone's answers stay as they are. Players can change them until ${normalTime(game)}, when a new lineup is generated.`,
  );
  await button(captain, GO_BACK).click();
  expect(await storedLineup(game)).toBe("true 7 0");
  await undo(captain);
  await expect.poll(() => visibleText(captain), "the page is as it was before").toBe(before);

  await page.reload();
  await says(page, until);
  await expectOwnAnswer(page, SEVEN.Marlowe!);
  await button(page, "Change my answer").click();
  await answer(page, NOT_COMING);
  await captain.reload();
  await generate(captain);
  expect(await storedLineup(game)).toBe("true 6 0");
  await page.reload();
  await expectPlace(page, NOT_PLAYING, REASONS.cantCome);
});

test("LOCK-14 LOCK-15 LOCK-5 with fewer than 5 players nothing is generated, and closed answers without a lineup can be opened again", async ({
  page,
  newPerson,
}) => {
  const { Juniper, Marlowe, Aster, Bramble, Clover } = SEVEN;
  const setting = await openGame({ Juniper, Marlowe, Aster, Bramble, Clover, Dahlia: NOT_COMING });
  const { marlowe, game } = setting;
  await openPage(page, setting);
  await ask(page, GENERATE);
  // Someone changes their answer while the question is open.
  await saveAnswer(marlowe, game, NOT_COMING);
  await button(page, YES_GENERATE).click();
  await expect(told(page, TOO_FEW_BY_NOW)).toBeVisible();
  await page.reload();
  await ask(page, GENERATE);
  await says(page, TOO_FEW_TO_GENERATE);
  await isGone(page, YES_GENERATE);
  await expect(main(page)).not.toContainText(/Your team sees it right away|You can undo this|answered, and count/);
  await button(page, GO_BACK).click();
  await expect(button(page, GENERATE)).toBeVisible();
  expect(await storedTimes(game)).toBe(`open until ${game.day} 08:00`);

  // As when the lineup couldn't be made after that.
  const closed = await earlyGame(SEVEN);
  const other = await newPerson();
  await openPage(other, closed);
  await expect(button(other, CHANGE)).toBeVisible();
  await ask(other, UNDO);
  await says(other, "Undo this?", "Everyone's answers stay as they are.");
  await expect(main(other)).not.toContainText(/Undo this lineup|Your team won't see it anymore/);
  await button(other, YES_UNDO).click();
  await expect(button(other, GENERATE)).toBeVisible();
  expect(await storedTimes(closed.game)).toBe(`open until ${closed.game.day} 08:00`);
});

test("LOCK-14 LOCK-15 SCH-3 a question from before something else changed never generates or undoes the wrong thing, and then the page shows how it is now", async ({
  newPerson,
}) => {
  const swapped = { ...SEVEN_PLAN, Aster: "middle", Bramble: "outside" };
  type Case = [name: typeof GENERATE | typeof UNDO, meanwhile: (setting: Setting) => Promise<unknown>, message: string | null, showsNow: (page: Page, setting: Setting) => Promise<unknown>];
  const cases: Case[] = [
    [GENERATE, async ({ juniper, team, game }) => {
      const moved = await moveGame(juniper, team, game, addDays(game.day, 3));
      // So that only the day is in the way.
      await answerForOthers(moved, { isComing: true, first: "Fill (any position)" });
    }, NOTHING_GENERATED, async (page, { game }) => {
      const moved = { ...game, day: addDays(game.day, 3) };
      await expectGame(page, moved);
      await expect(button(page, GENERATE)).toBeVisible();
      expect(await storedTimes(game)).toBe(`open until ${moved.day} 08:00`);
    }],
    [GENERATE, ({ juniper, game }) => cancelGame(juniper, game), null, async (page) => {
      await says(page, "Cancelled");
      await isGone(page, GENERATE, UNDO, CHANGE);
    }],
    [UNDO, ({ juniper, game }) => publishPlan(juniper, game, swapped), NOTHING_UNDONE, async (page, { game }) => {
      // The captain also sees everyone's choices, so this only looks at the order of the names.
      await expect(main(page)).toContainText(/Middle\s+Aster[^]*Clover/, { useInnerText: true });
      expect(await storedPlaces(game)).toContain("Aster middle, Bramble outside");
      await undo(page);
      expect(await storedLineup(game)).toBe("");
    }],
    [UNDO, ({ game }) => runAsOwner(`update public.games set would_close_at = now() where id = '${game.id}'`), TOO_LATE, async (page, { game }) => {
      await expect(button(page, CHANGE)).toBeVisible();
      await isGone(page, UNDO, GENERATE);
      expect(await storedLineup(game)).toBe("true 7 0");
    }],
  ];
  await Promise.all(
    cases.map(async ([name, meanwhile, message, showsNow]) => {
      const setting = await (name === GENERATE ? openGame(SEVEN) : earlyGame(SEVEN, SEVEN_PLAN));
      const page = await newPerson();
      await openPage(page, setting);
      await ask(page, name);
      await meanwhile(setting);
      await button(page, name === GENERATE ? YES_GENERATE : YES_UNDO).click();
      if (message) {
        await expect(told(page, message)).toBeVisible();
        await button(page, GO_BACK).click();
      }
      await showsNow(page, setting);
    }),
  );
});

test("LOCK-3 LOCK-14 LOCK-15 after a lost answer the page says that it may have worked, and trying again does it once", async ({
  newPerson,
}) => {
  await Promise.all(
    [loseNextAnswer, loseNextForm].map(async (lose) => {
      const setting = await openGame(SEVEN);
      const { game } = setting;
      const answers = await storedAnswers(game);
      const page = await newPerson();
      await openPage(page, setting);
      await ask(page, GENERATE);
      await lose(page);
      await button(page, YES_GENERATE).click();
      await expect(told(page, MAYBE_WORKED)).toBeVisible();
      const version = await storedVersion(game);
      expect(version !== "", "whether it worked").toBe(lose === loseNextAnswer);
      await button(page, YES_GENERATE).click();
      await expect(button(page, UNDO)).toBeVisible();
      expect(await storedLineup(game)).toBe("true 7 0");
      if (version) expect(await storedVersion(game), "nothing was published again").toBe(version);
      expect(await storedTimes(game)).toBe(`closed, undo until ${game.day} 08:00`);

      await ask(page, UNDO);
      await lose(page);
      await button(page, YES_UNDO).click();
      await expect(told(page, MAYBE_WORKED)).toBeVisible();
      await button(page, YES_UNDO).click();
      await expect(button(page, GENERATE)).toBeVisible();
      expect(await storedLineup(game)).toBe("");
      expect(await storedTimes(game)).toBe(`open until ${game.day} 08:00`);
      expect(await storedAnswers(game)).toBe(answers);
    }),
  );
});

// As long as it can be, with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";
const longest: Answer = { isComing: true, first: "Opposite", second: "Libero", sub: true };

for (const colorScheme of ["light", "dark"] as const) {
  test(`LOCK-14 LOCK-15 QUAL-1 QUAL-2 both buttons and their questions fit and are readable in ${colorScheme} mode`, async ({ newPerson }) => {
    const page = await newPerson({ colorScheme });
    const check = async (screen: string) => {
      // Buttons that just appeared wait for half a second, and look different until then.
      await page.clock.runFor(1000);
      await expectNoOldWords(page, screen);
      await expectScreenPasses(page, colorScheme, screen);
      if (colorScheme === "light") await expectFitsLargeText(page, screen);
    };
    await page.clock.install();
    const captain = await newAccount(longName);
    const team = await newTeam(captain, longName);
    await addTeammates(team, 12, longName);
    const game = await newGame(captain, team, { location: longName.repeat(2), opponent: longName });
    await answerForOthers(game, longest);
    // With one more who doesn't answer.
    await addTeammates(team, 1, "Silent");
    await openAs(page, captain, gamePath(team, game.id));
    await ask(page, GENERATE);
    await says(page, "13 players are coming. 1 hasn't answered, and counts as not coming.");
    await check("The question before generating");
    await button(page, YES_GENERATE).click();
    await expect(button(page, UNDO)).toBeVisible();
    await check("The lineup with both buttons");
    await ask(page, UNDO);
    await check("The question before undoing");
  });
}
