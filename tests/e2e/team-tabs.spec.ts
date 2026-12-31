// The tabs "Schedule" and "Roster" on a team's page. See "The team" in docs/design/schedule.md.
// How each of them looks in light and dark is in schedule-screens.spec.ts.
import { expect, type Locator, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import {
  dayIn,
  expectGames,
  expectTab,
  fillGame,
  gameForm,
  gameItems,
  gamePath,
  newGame,
  sendGame,
  shown,
  startIn,
  switchTo,
  tabLink,
  tabPath,
  toForm,
  type Tab,
} from "./games";
import { field, heading, main, tabTo, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  addTeammates,
  expectPlayers,
  invitePlayers,
  joinTeam,
  managePath,
  manageTeam,
  newTeam,
  openAs,
  removePlayer,
  teamPath,
  UNAVAILABLE,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const TABS: Tab[] = ["Schedule", "Roster"];
const refreshLink = (page: Page) => main(page).getByRole("link", { name: "Refresh", exact: true });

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

test("SCH-2 TEAM-7 'Roster' has the players and the way to manage the team, and nothing else", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await newGame(juniper, team);
  const player = await newPerson();
  await openAs(page, juniper, teamPath(team.id));
  await openAs(player, marlowe, teamPath(team.id));
  for (const one of [page, player]) {
    await expect(manageTeam(one), "in Schedule").toHaveCount(0);
    for (const tab of ["Schedule", "Roster"] as const) {
      await switchTo(one, tab);
      // These are about both.
      expect(await main(one).innerText(), `above ${tab}`).toMatch(
        /Falcons[^]*(incomplete[^]*Time zone: .*Denver|Time zone: .*Denver[^]*incomplete)[^]*Schedule\s+Roster/,
      );
    }
    await expect(manageTeam(one)).toBeVisible();
    await expect(refreshLink(one)).toBeVisible();
    await expect(main(one).getByRole("button")).toHaveCount(0);
    await expect(main(one).locator("input:visible")).toHaveCount(0);
    expect(await main(one).innerText()).toMatch(
      /Players \(2\)[^]*Juniper\s+Captain[^]*Marlowe[^]*Manage team\s*$/,
    );
  }
  await expectPlayers(page, [["Juniper", "Captain", "You"], ["Marlowe"]]);
  await expectPlayers(player, [["Juniper", "Captain"], ["Marlowe", "You"]]);
});

test("TEAM-3 TEAM-4 'Invite players' leads the captain of an incomplete team to the invite link, from both tabs", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  const player = await newPerson();
  await putSession(page.context(), juniper.session);
  const expectInvites = async (what: string) => {
    for (const tab of TABS) {
      await page.goto(tabPath(team, tab));
      await expectTab(page, tab);
      await expect(invitePlayers(page), `${what}, ${tab}`).toBeVisible();
      expect(await main(page).innerText(), `${what}, ${tab}`).toMatch(
        /This team is incomplete\.[^\n]*\s+Invite players\s[^]*Schedule\s+Roster/,
      );
      await invitePlayers(page).click();
      await expect(page).toHaveURL(managePath(team.id));
      await expect(field(page, "Invite link")).toHaveValue(new RegExp(team.code));
      // Only the heading is called that here.
      await expect(invitePlayers(page)).toHaveCount(0);
    }
  };
  await expectInvites("one player");
  await joinTeam(marlowe, team.code);
  await addTeammates(team, 2);
  await expectInvites("4 players");
  await putSession(player.context(), marlowe.session);
  for (const tab of TABS) {
    await player.goto(tabPath(team, tab));
    await expect(main(player)).toContainText("This team is incomplete. It needs 1 more player.");
    await expect(invitePlayers(player), `for a player, ${tab}`).toHaveCount(0);
  }

  await addTeammates(team, 1, "Fifth");
  for (const tab of TABS) {
    await page.goto(tabPath(team, tab));
    await expectTab(page, tab);
    await expect(main(page)).not.toContainText("incomplete");
    await expect(invitePlayers(page), `5 players, ${tab}`).toHaveCount(0);
  }
  await removePlayer(juniper, team, "Fifth 1");
  await page.reload();
  await expect(invitePlayers(page), "4 players again").toBeVisible();
});

test("SCH-2 QUAL-1 switching tabs is instant, and adds nothing to the browser's history", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await openAs(page, juniper, "/account");
  await page.goto(teamPath(team.id));
  await expectTab(page, "Schedule");
  const places = await Promise.all(TABS.map((tab) => tabLink(page, tab).boundingBox()));
  const length = await page.evaluate(() => history.length);

  // Without a connection, nothing can be loaded.
  await page.context().setOffline(true);
  for (const tab of ["Roster", "Schedule", "Roster", "Roster"] as const) {
    await switchTo(page, tab);
    await expect(page).toHaveURL(tabPath(team, tab));
    expect(await Promise.all(TABS.map((one) => tabLink(page, one).boundingBox())), "the tabs don't move").toEqual(places);
  }
  await page.context().setOffline(false);
  expect(await page.evaluate(() => history.length)).toBe(length);

  for (const tab of ["Roster", "Schedule"] as const) {
    await switchTo(page, tab);
    await page.reload();
    await expectTab(page, tab);
    if (tab === "Roster") await refreshLink(page).click();
    await page.waitForLoadState();
    await expectTab(page, tab);
    await expect(page).toHaveURL(tabPath(team, tab));
  }
  await expectGames(page, [[shown(game), "Main gym"]]);
  await page.goBack();
  await expect(page).toHaveURL(/\/account$/);
});

test("SCH-2 'Refresh' shows the players and games as they are now, and stays on 'Roster'", async ({ page }) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  // The address has no tab, and with a game it would open on "Schedule".
  await openAs(page, juniper, teamPath(team.id));
  await expectTab(page, "Roster");
  const game = await newGame(juniper, team);
  await joinTeam(marlowe, team.code);
  await refreshLink(page).click();
  await expect(heading(page, "Players (2)")).toBeVisible();
  await expectTab(page, "Roster");
  await switchTo(page, "Schedule");
  await expectGames(page, [[shown(game), "Main gym"]]);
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

test("SCH-1 SCH-2 after adding the first game, the way back shows it", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper, "Herons");
  await openAs(page, juniper, teamPath(team.id));
  await switchTo(page, "Schedule");
  await toForm(page, "Add a game").click();
  const added = { day: dayIn(9), time: "19:00", location: "Side gym" };
  await fillGame(page, added);
  await sendGame(page).click();
  await expect(toForm(page, "Add another game")).toBeVisible();
  await main(page).getByRole("link", { name: "Herons", exact: true }).click();
  await expectTab(page, "Schedule");
  await expectGames(page, [[shown(added), "Side gym"]]);
});

test("SCH-2 QUAL-2 switching tabs works with the keyboard alone", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await newGame(juniper, team);
  await openAs(page, juniper, teamPath(team.id));
  for (const [tab, next] of [
    ["Roster", manageTeam(page)],
    ["Schedule", toForm(page, "Add a game")],
  ] as const) {
    await tabTo(page, tabLink(page, tab));
    await page.keyboard.press("Enter");
    await expectTab(page, tab);
    await expect(tabLink(page, tab), "focus stays on the tab").toBeFocused();
    // From here, Tab goes on into what can be seen, and to nothing that can't.
    for (let presses = 0; !(await next.evaluate((one) => one === document.activeElement)); presses += 1) {
      expect(presses, `Tab leads to what is in ${tab}`).toBeLessThan(20);
      await page.keyboard.press("Tab");
      const isShown = await page.evaluate(() => document.activeElement!.checkVisibility({ visibilityProperty: true }));
      expect(isShown, "what has focus can be seen").toBe(true);
    }
    // Back to the top, so that the next tab comes with Tab too.
    await page.locator("body").evaluate(() => (document.activeElement as HTMLElement).blur());
  }
});

test("SCH-2 QUAL-1 QUAL-2 the tabs are side by side on a phone, and the chosen one stands out by more than its color", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await newGame(juniper, team);
  await openAs(page, juniper, teamPath(team.id));
  /** What someone who sees no colors can tell apart. */
  const shape = (target: Locator) =>
    target.evaluate((element) => {
      const style = getComputedStyle(element);
      const isSeen = (color: string) => !/^transparent$|[,/] ?0\)$/.test(color);
      return {
        weight: style.fontWeight,
        size: style.fontSize,
        isUnderlined: style.textDecorationLine.includes("underline") && isSeen(style.textDecorationColor),
        isFilled: isSeen(style.backgroundColor),
        borders: (["Top", "Right", "Bottom", "Left"] as const).map((side) =>
          style[`border${side}Style`] !== "none" && isSeen(style[`border${side}Color`])
            ? style[`border${side}Width`]
            : "0px",
        ),
      };
    });
  for (const tab of ["Schedule", "Roster"] as const) {
    await switchTo(page, tab);
    // The pointer could change how the one below it looks.
    await page.mouse.move(0, 0);
    const [schedule, roster] = await Promise.all(TABS.map((one) => shape(tabLink(page, one))));
    expect(schedule, `with "${tab}" chosen`).not.toEqual(roster);
  }

  const [schedule, roster] = await Promise.all(TABS.map(async (tab) => (await tabLink(page, tab).boundingBox())!));
  expect(Math.abs(schedule.y - roster.y), "side by side").toBeLessThan(2);
  expect(roster.x).toBeGreaterThanOrEqual(schedule.x + schedule.width);
  // As in styles.ts for the other buttons, high enough to tap.
  for (const { height } of [schedule, roster]) expect(height).toBeGreaterThanOrEqual(24);

  // At twice the text size, both still fit and work.
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  for (const tab of TABS) {
    const { x, width } = (await tabLink(page, tab).boundingBox())!;
    expect(x, `${tab} at twice the text size`).toBeGreaterThanOrEqual(0);
    expect(x + width, `${tab} at twice the text size`).toBeLessThanOrEqual(360);
    await switchTo(page, tab);
  }
});
