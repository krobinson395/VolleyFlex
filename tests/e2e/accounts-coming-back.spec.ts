// Coming back to an account page that the browser kept in its memory, with Back or Forward. See
// "The team" in docs/design/schedule.md. Playwright turns that memory off, so these tests send
// the event that the browser sends then.
import { expect, type Page } from "@playwright/test";
import { newAccount } from "./accounts";
import { cancelGame, dayIn, expectGames, expectTab, newGame, shown, tabPath } from "./games";
import { button, comeBack, countSent, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  expectPlayers,
  joinTeam,
  managePath,
  newTeam,
  openAs,
  removePlayer,
  UNAVAILABLE,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

/** The same event, for a page that was loaded in the usual way. */
const showNormally = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
  });

test("SCH-2 SCH-4 TEAM-7 coming back to a team's page shows its games and players as they are now", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const first = await newGame(juniper, team);
  const player = await newPerson();
  await openAs(page, juniper, tabPath(team, "Roster"));
  await openAs(player, marlowe, tabPath(team, "Schedule"));
  await expectGames(player, [[shown(first), "Main gym"]]);
  await expectPlayers(page, [["Juniper", "Captain", "You"], ["Marlowe"]]);
  await cancelGame(juniper, first);
  const second = await newGame(juniper, team, { day: dayIn(9), location: "Side gym" });
  await joinTeam(aster, team.code);

  // A page that was just loaded is as new as it gets.
  for (const one of [page, player]) {
    const sent = countSent(one);
    await showNormally(one);
    await settle(one);
    expect(sent.count).toBe(0);
  }
  await expectGames(player, [[shown(first), "Main gym"]]);

  await comeBack(player, "Back");
  await expectGames(player, [
    [shown(second), "Side gym"],
    [shown(first), "Main gym", "Cancelled"],
  ]);
  await expectTab(player, "Schedule");
  await comeBack(page, "Back");
  await expectPlayers(page, [["Juniper", "Captain", "You"], ["Marlowe"], ["Aster"]]);
  await expectTab(page, "Roster");

  await removePlayer(juniper, team, "Marlowe");
  await comeBack(player, "Back");
  await expect(main(player)).toContainText(UNAVAILABLE);
  await expect(main(player)).not.toContainText(/Falcons|Side gym/);
});

test("SCH-2 TEAM-9 Back from the home page shows the games as they are now, and deleting the team names what goes", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await openAs(page, juniper, tabPath(team, "Schedule"));
  await expectGames(page, []);
  await page.getByRole("link", { name: "VolleyFlex", exact: true }).click();
  await expect(page).toHaveURL("/");
  const game = await newGame(juniper, team);
  await page.goBack();
  await expectGames(page, [[shown(game), "Main gym"]]);

  await page.goto(managePath(team.id));
  await expect(button(page, "Delete team")).toBeEnabled();
  await button(page, "Delete team").click();
  await expect(main(page)).toContainText(
    "This permanently deletes Falcons, with its games and lineups. It can't be undone.",
  );
});
