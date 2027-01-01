// The schedule on the team's page, and the page of each game. See docs/design/schedule.md.
// What the database refuses is in supabase/tests/schedule.test.sql, and when answers close
// is in schedule_times.test.sql.
import { expect } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { openWithClock, press } from "./breaking";
import {
  addAnother,
  addDays,
  askToCancel,
  cancelGame,
  CAPTAIN_MAKES,
  closing,
  dayIn,
  expectClosed,
  expectFilled,
  expectGame,
  expectGames,
  expectNoButtons,
  expectTab,
  fillGame,
  GAME_UNAVAILABLE,
  gameField,
  gameForm,
  gameItems,
  gamePath,
  moveTeam,
  newGame,
  newGamePath,
  nextNewYear,
  openForm,
  pastGames,
  PHOENIX,
  sendGame,
  shown,
  startIn,
  storedGames,
  storedLocations,
  switchTo,
  tabPath,
  toForm,
} from "./games";
import { button, expectFocusKept, field, main, pageSource, tabTo, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  addTeammates,
  askToDelete,
  joinTeam,
  leaveTeam,
  managePath,
  newTeam,
  openAs,
  sendTeam,
  teamForm,
  teamPath,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const NO_GAMES = "No games yet.";
const KEEP_CLOCK_TIME = "Games that haven't started keep their clock time.";

test("SCH-1 SCH-2 SCH-3 SCH-4 a captain adds, moves and cancels games, and a player sees all of it", { tag: "@quick" }, async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const player = await newPerson();
  await Promise.all([
    openAs(page, juniper, teamPath(team.id)),
    openAs(player, marlowe, teamPath(team.id)),
  ]);
  for (const one of [page, player]) {
    await switchTo(one, "Schedule");
    await expect(main(one).getByText(NO_GAMES, { exact: true })).toBeVisible();
  }
  await expect(toForm(player, "Add a game")).toHaveCount(0);

  const first = { day: dayIn(10), time: "19:00", location: "Main gym", opponent: "Night Owls", notes: "Side door" };
  await toForm(page, "Add a game").click();
  await expect(page).toHaveURL(newGamePath(team));
  await expect(main(page)).toContainText(
    "The lineup is generated at 8:00 AM that day, or 2 hours before a game that starts earlier than 10:00 AM. Players can answer until then.",
  );
  await fillGame(page, first);
  await sendGame(page).dblclick();
  await expect(page).toHaveURL(/\/games\/[\da-f-]{36}$/);
  await expectGame(page, first);
  await expect(main(page)).toContainText("Side door");
  await expect(main(page)).toContainText(closing(first));
  const firstPath = new URL(page.url()).pathname;

  await addAnother(page);
  await expect(page).toHaveURL(newGamePath(team, firstPath.split("/").at(-1)));
  const second = { day: addDays(first.day, 7), time: "19:00", location: "Main gym" };
  await expectFilled(page, { ...second, opponent: "", notes: "" });
  await fillGame(page, { location: "Side gym" });
  await sendGame(page).click();
  await expectGame(page, { ...second, location: "Side gym" });
  await (await askToCancel(page)).click();
  await expect(main(page)).toContainText("Cancelled");
  await expectNoButtons(page);

  // To another day, after the second game. Nobody has answered, so it doesn't ask.
  const moved = { ...first, day: addDays(second.day, 1), time: "09:30" };
  await page.goto(firstPath);
  await openForm(page);
  await expectFilled(page, first);
  await fillGame(page, { day: moved.day, time: moved.time });
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expectGame(page, moved);
  await expect(main(page)).toContainText(closing(moved));

  await switchTo(player, "Roster");
  await player.getByRole("link", { name: "Refresh", exact: true }).click();
  await switchTo(player, "Schedule");
  await expectGames(player, [
    [shown(second), "Side gym", "Cancelled"],
    [shown(moved), "Main gym", "vs. Night Owls"],
  ]);
  await expect(main(player)).not.toContainText(NO_GAMES);
  await expect(toForm(player, "Add a game")).toHaveCount(0);
  await gameItems(player).nth(1).getByRole("link").first().click();
  await expect(player).toHaveURL(firstPath);
  await expectGame(player, moved);
  await expect(main(player)).toContainText(closing(moved));
  await expectNoButtons(player);
  await expect(toForm(player, "Add another game")).toHaveCount(0);
});

test("SCH-2 TEAM-7 ACC-5 QUAL-3 only the team sees its games, and only the captain gets the forms", async ({
  page,
  context,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const [team, others] = await Promise.all([newTeam(juniper), newTeam(aster, "Herons")]);
  await Promise.all([joinTeam(marlowe, team.code), joinTeam(juniper, others.code)]);
  const game = await newGame(juniper, team, { location: "Secret gym", opponent: "Night Owls", notes: "Side door" });
  const secrets = /Secret gym|Night Owls|Side door|Falcons|America\/Denver|Juniper|Marlowe/;

  for (const account of [aster, null]) {
    await test.step(account ? "someone else" : "someone who isn't signed in", async () => {
      await context.clearCookies();
      if (account) await putSession(context, account.session);
      const seen = [];
      for (const id of [game.id, crypto.randomUUID(), "not-an-id"]) {
        const response = await page.goto(gamePath(team, id));
        await expect(main(page)).toContainText(GAME_UNAVAILABLE);
        seen.push([response!.status(), await page.title(), await main(page).innerText()]);
        expect(await pageSource(context, gamePath(team, id))).not.toMatch(secrets);
      }
      expect(seen[0], "a real game and a made-up ID look the same").toEqual(seen[1]);
      expect(seen[2]).toEqual(seen[1]);
      for (const path of [newGamePath(team), newGamePath(team, game.id)]) {
        await page.goto(path);
        await expect(main(page)).toBeVisible();
        await expect(gameForm(page)).toHaveCount(0);
        expect(await pageSource(context, path)).not.toMatch(secrets);
      }
    });
  }

  await test.step("under the address of another team", async () => {
    await openAs(page, aster, newGamePath(others, game.id));
    await expectFilled(page, { day: "", time: "", location: "" });
    expect(await pageSource(context, newGamePath(others, game.id))).not.toMatch(/Secret gym|Night Owls|Side door/);
    // Juniper is on both teams, and the captain of the one with the game.
    for (const account of [aster, juniper]) {
      await openAs(page, account, gamePath(others, game.id));
      await expect(main(page)).toContainText(GAME_UNAVAILABLE);
    }
  });

  await test.step("a player who isn't the captain", async () => {
    await openAs(page, marlowe, newGamePath(team));
    await expect(main(page)).toBeVisible();
    await expect(gameForm(page)).toHaveCount(0);
    await page.goto(gamePath(team, game.id));
    await expectGame(page, game);
    await expectNoButtons(page);
    // An account ID could be used to follow someone from team to team.
    for (const path of [gamePath(team, game.id), teamPath(team.id)]) {
      const source = await pageSource(context, path);
      expect(source).toContain("Secret gym");
      for (const secret of [juniper.id, juniper.email, team.code]) {
        expect(source.includes(secret), `a player gets ${secret}`).toBe(false);
      }
    }
    await leaveTeam(marlowe, team);
    await page.reload();
    await expect(main(page)).toContainText(GAME_UNAVAILABLE);
  });
});

test("SCH-2 SCH-4 LOCK-1 TEAM-6 games show by the team's clock on a phone set to another time zone, also after the team moves", async ({
  newPerson,
}) => {
  // It is always another time there, and often another day or even another year.
  const page = await newPerson({ timezoneId: "Asia/Tokyo" });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await moveTeam(juniper, team, PHOENIX);
  await openAs(page, juniper, managePath(team.id));
  await button(page, "Change team").click();
  await expect(teamForm(page)).toBeVisible();
  await expect(main(page)).not.toContainText(KEEP_CLOCK_TIME);

  const add = (location: string, details = {}) => newGame(juniper, team, { location, ...details });
  const soon = await startIn(90, await add("Soon gym"));
  const early = await add("Early gym", { day: nextNewYear(PHOENIX), time: "01:00", opponent: "Crows" });
  const last = await add("Last gym", { day: addDays(early.day, 1), time: "12:05" });
  await cancelGame(juniper, last);
  const [longAgo, hoursAgo, weeksAgo] = await Promise.all(
    ([["Old gym", -500], ["New gym", -2 / 24], ["Middle gym", -21]] as const).map(async ([location, days]) =>
      startIn(days * 24 * 60, await add(location)),
    ),
  );
  const isShown = (game: typeof soon) => [shown(game, PHOENIX), game.location];
  const coming = [isShown(soon), [...isShown(early), "vs. Crows"], [...isShown(last), "Cancelled"]];
  const past = [hoursAgo, weeksAgo, longAgo].map(isShown);

  await page.goto(teamPath(team.id));
  await expect(main(page)).toContainText(/Phoenix/);
  await expectTab(page, "Schedule");
  await expect(main(page), "the button is above the games").toContainText(
    /\bAdd a game\b[^]*Soon gym[^]*Past games/,
    { useInnerText: true },
  );
  await expectGames(page, coming);
  await expect(gameItems(page).nth(0)).not.toContainText("vs.");
  await pastGames(page).click();
  await expectGames(page, [...coming, ...past]);

  await gameItems(page).nth(1).getByRole("link").first().click();
  await expect(page).toHaveURL(gamePath(team, early.id));
  await expectGame(page, early, PHOENIX);
  // At 11:00 PM on New Year's Eve, which can be in another year than the game.
  await expect(main(page)).toContainText(closing(early, PHOENIX));
  await expect(main(page)).not.toContainText(CAPTAIN_MAKES);
  // It starts in less than 2 hours, so it takes no answers anymore, but it can still be moved.
  await page.goto(gamePath(team, soon.id));
  await expectGame(page, soon, PHOENIX);
  await expectClosed(page);
  await expect(button(page, "Change game")).toBeVisible();
  await page.goto(gamePath(team, hoursAgo.id));
  await expectGame(page, hoursAgo, PHOENIX);
  await expectNoButtons(page);

  // It is 3 hours earlier there, so none of these start because of it. The ones that have
  // started were at 7:00 PM in Phoenix, and stay so.
  await page.goto(managePath(team.id));
  await button(page, "Change team").click();
  await expect(main(page)).toContainText(KEEP_CLOCK_TIME);
  await field(page, "Time zone").selectOption("Pacific/Honolulu");
  await sendTeam(page).click();
  await expect(teamForm(page)).toHaveCount(0);
  await page.goto(tabPath(team, "Schedule"));
  await expect(main(page)).toContainText(/Honolulu/);
  await pastGames(page).click();
  const inHonolulu = (game: typeof soon) => [shown(game, "Pacific/Honolulu"), game.location];
  await expectGames(page, [soon, early, last, hoursAgo, weeksAgo, longAgo].map((game) =>
    game === last ? [...inHonolulu(game), "Cancelled"] : inHonolulu(game),
  ));
  await page.goto(gamePath(team, early.id));
  await expectGame(page, early, "Pacific/Honolulu");
  await expect(main(page)).toContainText(closing(early, "Pacific/Honolulu"));
});

test("SCH-2 TEAM-6 the page of a game names the time zone only until the game starts", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const add = (location: string) => newGame(juniper, team, { location });
  const [coming, soon, cancelled, begun, begunAndOff] = await Promise.all(
    ["Main gym", "Soon gym", "Off gym", "Past gym", "Past off gym"].map(add),
  );
  for (const game of [cancelled, begunAndOff]) await cancelGame(juniper, game);
  await startIn(60, soon);
  for (const game of [begun, begunAndOff]) await startIn(-1, game);
  const player = await newPerson();
  await putSession(page.context(), juniper.session);
  await putSession(player.context(), marlowe.session);
  for (const one of [page, player]) {
    for (const game of [coming, soon, cancelled]) {
      await one.goto(gamePath(team, game.id));
      await expect(main(one)).toContainText(game.location);
      await expect.soft(main(one), game.location).toContainText(/Time zone: .*Denver/);
    }
    for (const game of [begun, begunAndOff]) {
      await one.goto(gamePath(team, game.id));
      await expect(main(one)).toContainText(game.location);
      await expect.soft(main(one), game.location).not.toContainText(/time zone|Denver/i);
    }
  }
});

test("TEAM-9 the warning says that the games go too, and they do", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await cancelGame(juniper, await newGame(juniper, team));
  await startIn(-60, await newGame(juniper, team));
  await openAs(page, juniper, managePath(team.id));
  const askWithGames = async (forWhom: string) => {
    await page.reload();
    const send = await askToDelete(page, "Falcons", "delete");
    await expect(main(page)).toContainText(
      `This permanently deletes Falcons${forWhom}, with its games. It can't be undone.`,
    );
    return send;
  };
  await askWithGames("");
  await addTeammates(team, 1);
  await askWithGames(" for both players");
  await addTeammates(team, 1);
  await (await askWithGames(" for all 3 players")).click();
  await expect(page).toHaveURL("/account");
  expect(await storedGames(team)).toBe("");
  await page.goto(gamePath(team, game.id));
  await expect(main(page)).toContainText(GAME_UNAVAILABLE);
});

test("SCH-1 SCH-3 SCH-4 QUAL-2 adding, changing and cancelling a game all work with the keyboard alone", async ({
  page,
  context,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await putSession(context, juniper.session);
  await openWithClock(page, tabPath(team, "Schedule"), toForm(page, "Add a game"));
  const hasFocus = () => expect(main(page).locator(":focus")).toHaveCount(1);
  // Buttons that just appeared wait for half a second.
  const pressNext = async (name: string) => {
    await page.clock.runFor(1000);
    await press(page, name);
  };

  await tabTo(page, toForm(page, "Add a game"));
  await page.keyboard.press("Enter");
  await expect(gameForm(page)).toBeVisible();
  await expect(sendGame(page)).toBeEnabled();
  const game = { day: dayIn(12), time: "18:30", location: "Main gym", opponent: "Crows" };
  await tabTo(page, gameField(page, "day"));
  await fillGame(page, { day: game.day, time: game.time });
  await tabTo(page, gameField(page, "location"));
  await page.keyboard.press("Enter");
  await expect(gameField(page, "location")).toHaveAttribute("aria-invalid", "true");
  await expectFocusKept(page);
  await tabTo(page, gameField(page, "location"));
  await page.keyboard.type("Main gym");
  await page.keyboard.press("Tab");
  await expect(gameField(page, "opponent")).toBeFocused();
  await page.keyboard.type("Crows");
  await page.clock.runFor(1000);
  await page.keyboard.press("Enter");
  await expectGame(page, game);
  const added = await storedGames(team);

  await pressNext("Change game");
  await hasFocus();
  await tabTo(page, gameField(page, "notes"));
  await page.keyboard.type("Bring both shirts.");
  // A new line, and not the end of the form.
  await page.keyboard.press("Enter");
  await page.keyboard.type("<b>Side door</b>");
  await press(page, "Cancel");
  await expect(gameForm(page)).toHaveCount(0);
  await hasFocus();
  expect(await storedGames(team)).toBe(added);
  await pressNext("Change game");
  await expectFilled(page, { ...game, notes: "" });
  await gameField(page, "notes").fill("Bring both shirts.\n<b>Side door</b>");
  await page.clock.runFor(1000);
  await sendGame(page).press("Enter");
  await expect(gameForm(page)).toHaveCount(0);
  await expectFocusKept(page);
  await expect
    .poll(() => main(page).innerText(), "the notes keep their lines")
    .toMatch(/Bring both shirts\.\s*\n\s*<b>Side door<\/b>/);

  await pressNext("Cancel game");
  await expect(button(page, "Yes, cancel it")).toBeVisible();
  await hasFocus();
  await press(page, "Keep the game");
  await expect(button(page, "Yes, cancel it")).toHaveCount(0);
  await hasFocus();
  await expect(main(page)).not.toContainText("Cancelled");
  await page.clock.runFor(1000);
  const yes = await askToCancel(page);
  await page.clock.runFor(1000);
  await yes.press("Enter");
  await expect(main(page)).toContainText("Cancelled");
  await expectNoButtons(page);
  await expectFocusKept(page);
  expect(await storedLocations(team)).toBe("Main gym");
});

test("SCH-2 a game that starts while the list is open moves to the past ones", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await openAs(page, juniper, teamPath(team.id));
  await expectGames(page, [[shown(game), "Main gym"]]);
  const begun = await startIn(-1, game);
  await switchTo(page, "Roster");
  await page.getByRole("link", { name: "Refresh", exact: true }).click();
  await switchTo(page, "Schedule");
  await expectGames(page, []);
  await pastGames(page).click();
  await expectGames(page, [[shown(begun), "Main gym"]]);
});
