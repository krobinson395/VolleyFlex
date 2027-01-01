// How the pages for games look in each of their states, on a phone.
import { expect, type Page } from "@playwright/test";
import { newAccount } from "./accounts";
import {
  askToCancel,
  cancelGame,
  dayIn,
  expectGames,
  GAME_CHANGED,
  gamePath,
  newGame,
  openForm,
  pastGames,
  sendGame,
  shown,
  startIn,
  switchTo,
} from "./games";
import { asSet, chooseTime, expectNote, TEAM_NOTE } from "./lineup-times";
import { button, expectFitsLargeText, expectScreenPasses, main, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { askToDelete, joinTeam, managePath, newTeam, openAs, teamForm, teamPath } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

// As long as they can be, with nowhere to break the line.
const longTeam = "Wimberlodaquintafrosselmarupindevotalkee";
const longPlace = "Wimberlodaquintafrosselmarupindevotalkee".repeat(3).slice(0, 100);
const longOpponent = "Quillonamberstavidorwexlimaturnepodrisha";
const longNotes = longPlace.repeat(5);

const details = { location: longPlace, opponent: longOpponent, notes: longNotes };

for (const colorScheme of ["light", "dark"] as const) {
  /** Prepares a page, and what checks the screen that it shows. */
  const start = async (page: Page) => {
    // Buttons that just appeared wait for half a second. This is quicker.
    await page.clock.install();
    const skipPause = () => page.clock.runFor(1000);
    const check = async (screen: string) => {
      // Contrast doesn't count for what looks disabled, so this waits until nothing does.
      await skipPause();
      await expect(page).toHaveTitle(/\S \| VolleyFlex$/);
      await expect(page.locator("title")).toHaveCount(1);
      await expectScreenPasses(page, colorScheme, screen);
      // Colors make no difference to this one.
      if (colorScheme === "light") await expectFitsLargeText(page, screen);
    };
    return { skipPause, check };
  };

  test(`SCH-2 SCH-3 SCH-4 QUAL-1 QUAL-2 the page of a game fits and is readable for the captain in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { skipPause, check } = await start(page);
    const captain = await newAccount(longOpponent);
    const team = await newTeam(captain, longTeam);
    const coming = await newGame(captain, team, { ...details, day: dayIn(3) });

    await openAs(page, captain, gamePath(team, coming.id));
    await expect(main(page)).toContainText(longNotes);
    await check("The page of a game for the captain");
    await skipPause();
    await askToCancel(page);
    await check("The page of a game, before cancelling it");
    await button(page, "Keep the game").click();
    await skipPause();
    await openForm(page);
    await chooseTime(page, "The day before", "8:00 PM");
    await expectNote(page, asSet({ day: dayIn(2), time: "20:00" }));
    await check("The form for changing a game");
    await newGame(captain, team, { ...coming, notes: "Side door" });
    await sendGame(page).click();
    await expect(told(page, GAME_CHANGED)).toBeVisible();
    await check("The form for changing a game that has changed since");
  });

  test(`SCH-2 TEAM-7 TEAM-9 QUAL-1 QUAL-2 the pages of a team with games fit and are readable in ${colorScheme} mode`, { tag: colorScheme === "light" ? "@wide" : [] }, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { skipPause, check } = await start(page);
    const [captain, player] = await Promise.all([longOpponent, "Marlowe"].map(newAccount));
    const team = await newTeam(captain, longTeam);
    await joinTeam(player, team.code);
    const [coming, cancelled, closed, past] = await Promise.all(
      [dayIn(3), dayIn(400), dayIn(2), dayIn(1)].map((day) => newGame(captain, team, { ...details, day })),
    );
    await cancelGame(captain, cancelled);
    const [soon, over] = [await startIn(60, closed), await startIn(-60 * 24 * 400, past)];

    await openAs(page, captain, teamPath(team.id));
    await pastGames(page).click();
    await expectGames(page, [
      [shown(soon), longPlace, longOpponent],
      [shown(coming)],
      [shown(cancelled), "Cancelled"],
      [shown(over)],
    ]);
    await check("The schedule of a team");
    await switchTo(page, "Roster");
    await check("The roster of a team with games");
    await page.goto(managePath(team.id));
    await button(page, "Change team").click();
    await expect(teamForm(page)).toContainText("Games that haven't started keep their clock time.");
    await chooseTime(page, "Hours before the start", "12 hours");
    await expect(teamForm(page)).toContainText(TEAM_NOTE);
    await check("The page for managing a team with games, and the form for changing it");
    await page.reload();
    await skipPause();
    await askToDelete(page, longTeam, "");
    await check("The page for managing a team with games, before deleting it");
  });
}
