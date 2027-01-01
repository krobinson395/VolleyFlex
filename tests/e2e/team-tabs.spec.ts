// The tabs "Schedule" and "Roster" on a team's page. See "The team" in docs/design/schedule.md.
// How each of them looks in light and dark is in schedule-screens.spec.ts.
import { expect } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import {
  expectTab,
  gameForm,
  gameItems,
  gamePath,
  newGame,
  startIn,
  switchTo,
  tabLink,
  tabPath,
  toForm,
  type Tab,
} from "./games";
import { main, test } from "./pickup";
import { accountsSite } from "./sites";
import { joinTeam, newTeam, openAs, teamPath, UNAVAILABLE } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const TABS: Tab[] = ["Schedule", "Roster"];

test("SCH-2 TEAM-7 a team's page opens on the schedule once there are games, and on the tab in its address", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const [none, coming, past] = await Promise.all(["Falcons", "Herons", "Crows"].map((name) => newTeam(juniper, name)));
  await Promise.all([none, coming, past].map((team) => joinTeam(marlowe, team.code)));
  await newGame(juniper, coming);
  await startIn(-60, await newGame(juniper, past));
  const player = await newPerson();
  await putSession(page.context(), juniper.session);
  await putSession(player.context(), marlowe.session);

  await Promise.all(
    [page, player].map(async (one) => {
      for (const [team, first] of [[none, "Roster"], [coming, "Schedule"], [past, "Schedule"]] as const) {
        for (const [query, tab] of [
          ["", first],
          ["?tab=schedule", "Schedule"],
          ["?tab=roster", "Roster"],
          ["?tab=", first],
          ["?tab=players", first],
        ] as const) {
          await test.step(`${team.name}${query}`, async () => {
            await one.goto(teamPath(team.id) + query);
            await expectTab(one, tab);
          });
        }
      }
    }),
  );

  await test.step("someone else gets no tabs", async () => {
    for (const tab of TABS) {
      await openAs(player, aster, tabPath(coming, tab));
      await expect(main(player)).toContainText(UNAVAILABLE);
      for (const name of TABS) await expect(tabLink(player, name)).toHaveCount(0);
    }
  });
});

test("SCH-2 going back to a team's page shows the tab that was open", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  // Without games, "Schedule" isn't what opens first.
  const [empty, team] = await Promise.all([newTeam(juniper), newTeam(juniper, "Herons")]);
  const game = await newGame(juniper, team);
  await openAs(page, juniper, teamPath(empty.id));
  await switchTo(page, "Schedule");
  await toForm(page, "Add a game").click();
  await expect(gameForm(page)).toBeVisible();
  await page.goBack();
  await expectTab(page, "Schedule");

  await page.goto(teamPath(team.id));
  await switchTo(page, "Roster");
  await switchTo(page, "Schedule");
  await gameItems(page).getByRole("link").first().click();
  await expect(page).toHaveURL(gamePath(team, game.id));
  await page.goBack();
  await expectTab(page, "Schedule");
  await switchTo(page, "Roster");
  await main(page).getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveURL("/account");
  await page.goBack();
  await expectTab(page, "Roster");
});
