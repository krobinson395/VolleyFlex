// Coming back to an account page that the browser kept in its memory, with Back or Forward. See
// "The team" in docs/design/schedule.md. Playwright turns that memory off, so these tests send
// the event that the browser sends then.
import { expect, type Page } from "@playwright/test";
import { expectProfile, expectSignedOut, newAccount, PROFILE, putSession } from "./accounts";
import { holdAnswers } from "./breaking";
import {
  cancelGame,
  dayIn,
  expectFilled,
  expectGame,
  expectGames,
  expectTab,
  fillGame,
  gamePath,
  newGame,
  newGamePath,
  PHOENIX,
  shown,
  switchTo,
  tabPath,
  toForm,
} from "./games";
import { button, comeBack, countSent, field, heading, main, settle, test, told } from "./pickup";
import { accountsSite } from "./sites";
import {
  callAs,
  deleteTeam,
  expectOthers,
  expectPlayers,
  joinTeam,
  managePath,
  newTeam,
  openAs,
  removePlayer,
  sendTeam,
  storedTeams,
  teamForm,
  UNAVAILABLE,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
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

test("SCH-2 TEAM-7 after coming back, the tabs work before the page is up to date", async ({ page }) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  const first = await newGame(juniper, team);
  await openAs(page, juniper, tabPath(team, "Schedule"));
  await expectGames(page, [[shown(first), "Main gym"]]);
  const second = await newGame(juniper, team, { day: dayIn(9), location: "Side gym" });
  await joinTeam(marlowe, team.code);

  const [update] = await holdAnswers(page, 1);
  await comeBack(page, "Back");
  await update.isDone();
  await switchTo(page, "Roster");
  await expect(page).toHaveURL(tabPath(team, "Roster"));
  // Still the old players, so the answer wasn't there yet.
  await expectPlayers(page, [["Juniper", "Captain", "You"]]);

  await update.arrives();
  await expectPlayers(page, [["Juniper", "Captain", "You"], ["Marlowe"]]);
  await expectTab(page, "Roster");
  await expect(page).toHaveURL(tabPath(team, "Roster"));
  await switchTo(page, "Schedule");
  await expectGames(page, [
    [shown(second), "Side gym"],
    [shown(first), "Main gym"],
  ]);
});

test("SCH-2 TEAM-7 coming back sends one request for the update, and doesn't load the page again", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await openAs(page, juniper, tabPath(team, "Schedule"));
  await expect(toForm(page, "Add a game")).toBeVisible();
  await settle(page);
  const game = await newGame(juniper, team);

  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") sent.push("a POST");
    else if ("rsc" in request.headers()) sent.push("a GET with the rsc header");
    else if (request.isNavigationRequest()) sent.push("the whole page");
  });
  await comeBack(page, "Back");
  await expectGames(page, [[shown(game), "Main gym"]]);
  await settle(page);
  expect(sent).toEqual(["a POST"]);
});

test("TEAM-5 TEAM-6 coming back to 'Manage team' shows who joined, and keeps what was typed", async ({
  page,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await openAs(page, juniper, managePath(team.id));
  await button(page, "Change team").click();
  await field(page, "Team name").fill("Night Owls");
  await joinTeam(marlowe, team.code);
  await callAs(juniper, "save_team", { p_team_id: team.id, p_name: "Falcons", p_time_zone: PHOENIX });
  const before = await storedTeams(juniper);
  await comeBack(page, "Back");
  await expectOthers(page, ["Marlowe"]);
  await expect(field(page, "Team name")).toHaveValue("Night Owls");
  await expect(field(page, "Time zone")).toHaveValue("America/Denver");
  // The form still knows what it started with, so it can't undo the new time zone.
  await sendTeam(page).click();
  await expect(told(page, "This team has changed since you opened it")).toBeVisible();
  expect(await storedTeams(juniper)).toBe(before);
});

test("ACC-1 SCH-1 SCH-2 TEAM-1 coming back to the other account pages shows how things are now, and keeps what was typed", async ({
  page,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const [team, old] = await Promise.all([newTeam(juniper), newTeam(marlowe, "Herons")]);
  const game = await newGame(juniper, team);
  await joinTeam(juniper, old.code);
  const context = page.context();
  await putSession(context, juniper.session);
  const open = async (path: string) => {
    const one = await context.newPage();
    await one.goto(path);
    return one;
  };
  const typed = { day: dayIn(9), location: "Side gym", notes: "Side door" };
  const [account, ofGame, adding, creating] = await Promise.all(
    ["/account", gamePath(team, game.id), newGamePath(team), "/account/teams/new"].map(open),
  );
  await expect(main(account)).toContainText("Herons");
  const profile = await open(PROFILE);
  await expectProfile(profile, "Juniper");
  await fillGame(adding, typed);
  await field(creating, "Team name").fill("Night Owls");
  await field(creating, "Time zone").selectOption(PHOENIX);

  await deleteTeam(marlowe, old);
  const moved = { ...game, day: dayIn(25), time: "18:15", location: "New gym" };
  await newGame(juniper, team, moved);
  for (const one of [account, ofGame, adding, creating]) await comeBack(one, "Back");
  await expect(main(account)).not.toContainText("Herons");
  await expect(main(account)).toContainText("Falcons");
  await expectGame(ofGame, moved);
  await settle(adding);
  await expectFilled(adding, typed);
  await expect(field(creating, "Team name")).toHaveValue("Night Owls");
  await expect(field(creating, "Time zone")).toHaveValue(PHOENIX);

  // Someone who signed out in the meantime can't look at the team with Back.
  await context.clearCookies({ name: /^sb-/ });
  await comeBack(ofGame, "Back");
  await expect(main(ofGame)).not.toContainText("New gym");
  await comeBack(profile, "Back");
  await expectSignedOut(profile);
  await expect(main(profile)).not.toContainText("Juniper");
});

test("SCH-2 TEAM-5 coming back without a connection leaves the page as it was, without a message", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await newGame(juniper, team);
  await putSession(page.context(), juniper.session);
  const managing = await page.context().newPage();
  await Promise.all([page.goto(tabPath(team, "Schedule")), managing.goto(managePath(team.id))]);
  await button(managing, "Change team").click();
  await field(managing, "Team name").fill("Night Owls");
  const texts = await Promise.all([page, managing].map((one) => main(one).innerText()));
  await newGame(juniper, team, { day: dayIn(9), location: "Side gym" });

  await page.context().setOffline(true);
  for (const [index, one] of [page, managing].entries()) {
    const failed = one.waitForEvent("requestfailed", { timeout: 5000 });
    await comeBack(one, "Back");
    await failed;
    await settle(one);
    expect(await main(one).innerText()).toBe(texts[index]);
    await expect(told(one, /\w/)).toHaveCount(0);
  }
  await expect(field(managing, "Team name")).toHaveValue("Night Owls");
  // The next time works again.
  await page.context().setOffline(false);
  await comeBack(page, "Back");
  await expect(main(page)).toContainText("Side gym");
  await expect(toForm(page, "Add a game")).toBeVisible();
  await expect(teamForm(managing)).toBeVisible();
  await expect(heading(managing, "Manage team")).toBeVisible();
});
