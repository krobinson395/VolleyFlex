// Buttons for games that a double tap must not press by accident, because they appear or
// move when something else is pressed. The clock stands still, so the second tap is always
// too soon. See docs/design/schedule.md.
import { expect, type Locator, type Page } from "@playwright/test";
import { newAccount, PROFILE, putSession, toProfile } from "./accounts";
import { keepPressing, openWithClock } from "./breaking";
import {
  answerForm,
  backToTeam,
  dayIn,
  expectNoButtons,
  expectOwnAnswer,
  FILL,
  fillAnswer,
  fillGame,
  gameField,
  gameForm,
  gamePath,
  newGame,
  newGamePath,
  openForm,
  saveAnswer,
  sendAnswer,
  sendGame,
  storedAnswers,
  storedGames,
  storedLocations,
  switchTo,
  toForm,
  YES_MOVE,
  type Tab,
} from "./games";
import { button, field, heading, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  joinQuestion,
  keepInvite,
  managePath,
  newTeam,
  sendTeam,
  stillCaptain,
  teamForm,
  teamPath,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

/** Taps the middle of a button, and gives back a way to tap the same place again. */
async function tap(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await target.boundingBox())!;
  const again = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  await again();
  return again;
}
/** Presses buttons that aren't ready, as a second tap would. */
async function pressTooSoon(page: Page, ...names: string[]) {
  for (const name of names) await button(page, name).click({ force: true });
  await settle(page);
}

test("SCH-1 QUAL-1 a double tap adds one game, and presses nothing on its page", async ({ newPerson }) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, newGamePath(team), gameForm(page));
  await fillGame(page, { day: dayIn(9), time: "19:00", location: "Main gym" });
  await page.clock.runFor(1000);
  const again = await tap(page, sendGame(page));
  await again();
  await expect(toForm(page, "Add another game")).toBeVisible();
  const added = await storedGames(team);
  await again();
  await pressTooSoon(page, "Cancel game", "Change game");
  await expect(button(page, "Yes, cancel it")).toHaveCount(0);
  await expect(gameForm(page)).toHaveCount(0);
  // The two that are beside each other, near the top.
  for (const link of [toForm(page, "Add another game"), backToTeam(page)]) {
    await keepPressing(page, () => link.click({ force: true, timeout: 2000 }));
  }
  await expect(page).toHaveURL(/\/games\/[\da-f-]{36}$/);
  expect(await storedLocations(team)).toBe("Main gym");
  expect(await storedGames(team)).toBe(added);
  await page.clock.runFor(1000);
  await toForm(page, "Add another game").tap();
  await expect(page).toHaveURL(/\?after=/);
});

test("SCH-1 SCH-2 QUAL-1 tapping 'Add game' again and again never leads away from the new game", async ({
  newPerson,
}) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, newGamePath(team), gameForm(page));
  await fillGame(page, { day: dayIn(9), time: "19:00", location: "Main gym" });
  await page.clock.runFor(1000);
  await sendGame(page).tap();
  await expect(backToTeam(page)).toBeVisible();
  const address = page.url();
  expect(address).toMatch(/\/games\/[\da-f-]{36}$/);
  await keepPressing(page, () => backToTeam(page).click({ force: true, timeout: 2000 }));
  await expect(page).toHaveURL(address);
  await page.clock.runFor(1000);
  await backToTeam(page).tap();
  await expect(heading(page, "Falcons")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(teamPath(team.id));
});

test("PREF-1 PREF-4 QUAL-1 a double tap saves an answer once, and never opens or closes the form again", async ({
  newPerson,
}) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, gamePath(team, game.id), answerForm(page));
  await fillAnswer(page, { isComing: true, first: "Setter", second: FILL });
  await page.clock.runFor(1000);
  const change = button(page, "Change my answer");
  let again = await tap(page, sendAnswer(page));
  await again();
  await expectOwnAnswer(page, { isComing: true, first: "Setter", second: FILL });
  await again();
  await keepPressing(page, () => change.click({ force: true }));
  await expect(answerForm(page), "Save again and again").toHaveCount(0);
  await expect(gameForm(page)).toHaveCount(0);
  await expect(page).toHaveURL(gamePath(team, game.id));

  await page.clock.runFor(1000);
  again = await tap(page, change);
  await expect(answerForm(page)).toBeVisible();
  await again();
  for (const name of ["Save", "Cancel"]) {
    await answerForm(page).getByRole("button", { name, exact: true }).click({ force: true });
  }
  await settle(page);
  await expect(answerForm(page), "Change my answer twice").toBeVisible();

  await page.clock.runFor(1000);
  again = await tap(page, button(page, "Cancel"));
  await expect(answerForm(page)).toHaveCount(0);
  await again();
  await keepPressing(page, () => change.click({ force: true }));
  await expect(answerForm(page), "Cancel again and again").toHaveCount(0);
  expect(await storedAnswers(game)).toBe("Juniper setter fill");
  await page.clock.runFor(1000);
  await change.tap();
  await expect(answerForm(page)).toBeVisible();
});

test("SCH-3 QUAL-1 a double tap never clears the answers for a game", async ({ newPerson }) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await saveAnswer(juniper, game, { isComing: true, first: FILL });
  const before = await storedGames(team);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, gamePath(team, game.id), button(page, "Change game"));
  await openForm(page);
  await fillGame(page, { day: dayIn(9) });
  await page.clock.runFor(1000);
  const yes = button(page, YES_MOVE);
  let again = await tap(page, sendGame(page));
  await expect(yes).toBeVisible();
  await again();
  await pressTooSoon(page, YES_MOVE, "Go back");
  await keepPressing(page, () => yes.click({ force: true }));
  await expect(yes).toBeVisible();
  expect(await storedGames(team)).toBe(before);

  await page.clock.runFor(1000);
  again = await tap(page, button(page, "Go back"));
  await expect(yes).toHaveCount(0);
  await again();
  await keepPressing(page, () => sendGame(page).click({ force: true }));
  await expect(yes, "Go back again and again").toHaveCount(0);
  await expect(gameField(page, "day")).toHaveValue(dayIn(9));
  expect(await storedAnswers(game)).toBe("Juniper fill");

  await page.clock.runFor(1000);
  await sendGame(page).tap();
  // The half second only starts once the question is there.
  await expect(yes).toBeVisible();
  await page.clock.runFor(1000);
  again = await tap(page, yes);
  await again();
  await expect(gameForm(page)).toHaveCount(0);
  await again();
  await pressTooSoon(page, "Change game", "Cancel game");
  await expect(gameForm(page)).toHaveCount(0);
  await expect(button(page, "Yes, cancel it")).toHaveCount(0);
  expect(await storedAnswers(game)).toBe("");
  expect(await storedLocations(team)).toBe("Main gym");
});

test("SCH-3 QUAL-1 closing the form for a game with a double tap or Enter twice doesn't open it again", async ({
  newPerson,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await Promise.all(
    (["Cancel", "Save", "Enter"] as const).map(async (way) => {
      const game = await newGame(juniper, team, { location: `${way} gym` });
      const page = await newPerson({ hasTouch: true, isMobile: true });
      await putSession(page.context(), juniper.session);
      await openWithClock(page, gamePath(team, game.id), button(page, "Change game"));
      await openForm(page);
      await page.clock.runFor(1000);
      let again = () => page.keyboard.press("Enter");
      if (way === "Enter") await gameField(page, "location").press("Enter");
      // The form for an answer has a "Save" too.
      else again = await tap(page, gameForm(page).getByRole("button", { name: way, exact: true }));
      await expect(gameForm(page)).toHaveCount(0);
      await again();
      await pressTooSoon(page, "Change game", "Cancel game");
      await keepPressing(page, () => button(page, "Change game").click({ force: true }));
      await expect(gameForm(page), `${way} again and again`).toHaveCount(0);
      await expect(button(page, "Yes, cancel it"), `${way} again and again`).toHaveCount(0);
      await page.clock.runFor(1000);
      await openForm(page);
    }),
  );
});

test("SCH-4 QUAL-1 a double tap doesn't cancel a game", async ({ newPerson }) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  const before = await storedGames(team);
  await putSession(page.context(), juniper.session);
  await openWithClock(page, gamePath(team, game.id), button(page, "Cancel game"));
  const yes = button(page, "Yes, cancel it");

  let again = await tap(page, button(page, "Cancel game"));
  await expect(yes).toBeVisible();
  await again();
  await pressTooSoon(page, "Yes, cancel it");
  await expect(yes).toBeVisible();
  await keepPressing(page, () => yes.click({ force: true }));
  expect(await storedGames(team)).toBe(before);

  again = await tap(page, button(page, "Keep the game"));
  await expect(yes).toHaveCount(0);
  await again();
  await pressTooSoon(page, "Cancel game", "Change game");
  await expect(yes, "Keep the game twice").toHaveCount(0);
  await expect(gameForm(page)).toHaveCount(0);

  await page.clock.runFor(1000);
  await button(page, "Cancel game").tap();
  await page.clock.runFor(1000);
  again = await tap(page, yes);
  await expect(main(page)).toContainText("Cancelled");
  await again();
  await settle(page);
  await expect(page).toHaveURL(gamePath(team, game.id));
  await expectNoButtons(page);
});

/** What tells someone that a button or link can't be pressed. */
const look = (target: Locator) =>
  target.evaluate((element) => {
    const { opacity, color, backgroundColor, borderTopColor } = getComputedStyle(element);
    return { opacity, color, backgroundColor, borderTopColor };
  });

for (const { name, open, pathTo, expectWorks } of [
  {
    name: "Delete account",
    open: "Change name",
    pathTo: () => PROFILE,
    expectWorks: (page: Page) => expect(main(page)).toContainText(stillCaptain("this team")),
  },
  {
    name: "Add another game",
    open: "Change game",
    pathTo: (team: string, game: string) => `${teamPath(team)}/games/${game}`,
    expectWorks: async (page: Page) => {
      await expect(page).toHaveURL(/\/games\/new\b/);
      await expect(main(page).locator("form")).toBeVisible();
    },
  },
]) {
  test(`QUAL-1 QUAL-2 "${name}" and the button near it look disabled for half a second after a form closes, and then work`, async ({
    page,
    context,
  }) => {
    const juniper = await newAccount("Juniper");
    const team = await newTeam(juniper);
    const game = await newGame(juniper, team);
    const path = pathTo(team.id, game.id);
    await putSession(context, juniper.session);
    const beside = button(page, open);
    await openWithClock(page, path, beside);
    // The first one is a button, and the other a link.
    const link = main(page).getByRole("link", { name, exact: true }).or(button(page, name));
    const ready = await look(beside);
    expect(await look(link), "the link and the button look the same").toEqual(ready);
    /** The page can take a moment to show it. */
    const expectLook = async (what: string, isReady: boolean) => {
      await expect.poll(async () => (await look(beside)).opacity === ready.opacity, what).toBe(isReady);
      await expect.poll(() => look(link), `the link, ${what}`).toEqual(await look(beside));
    };

    await beside.click();
    await button(page, "Cancel").click();
    await expect(button(page, "Cancel")).toHaveCount(0);
    await expectLook("right after closing", false);
    // Each press starts the half second again.
    const presses = [
      () => link.click({ force: true, timeout: 2000 }),
      () => link.press("Enter"),
      () => beside.click({ force: true }),
    ];
    for (const press of presses) {
      await page.clock.runFor(450);
      await press();
    }
    await settle(page);
    await expect(page).toHaveURL(path);
    await expect(link, "nothing opened in its place").toBeVisible();
    await expect(button(page, "Cancel"), "the form").toHaveCount(0);
    await page.clock.runFor(450);
    await expectLook("shortly before half a second", false);
    await page.clock.runFor(100);
    await expectLook("shortly after half a second", true);
    // Keyboard users didn't lose their place while it was disabled.
    await link.press("Enter");
    await expectWorks(page);
  });
}

test('TEAM-4 QUAL-1 QUAL-2 "Create a team" looks disabled for half a second after "Not now", and then works, and "Your account" waits too', async ({
  page,
  context,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  // With a team, the link is outlined.
  const [, herons] = await Promise.all([newTeam(juniper), newTeam(marlowe, "Herons")]);
  await putSession(context, juniper.session);
  await openWithClock(page, PROFILE, button(page, "Change name"));
  const ready = await look(button(page, "Change name"));
  await keepInvite(context, herons.code);
  await page.goto("/account");
  await expect(joinQuestion(page, "Herons")).toBeVisible();
  const link = main(page).getByRole("link", { name: "Create a team", exact: true });
  // "Not now" waits at first, once the page's scripts have run.
  await expect(async () => {
    await page.clock.runFor(1000);
    expect(await look(link), "the link looks like the buttons").toEqual(ready);
  }).toPass();

  await button(page, "Not now").click();
  await expect(joinQuestion(page, "Herons")).toHaveCount(0);
  const opacity = async () => (await look(link)).opacity;
  await expect.poll(opacity, "right after").not.toBe(ready.opacity);
  // Each press starts the half second again.
  for (const press of [
    () => link.click({ force: true, timeout: 2000 }),
    () => link.press("Enter"),
    () => toProfile(page).click({ force: true, timeout: 2000 }),
  ]) {
    await page.clock.runFor(450);
    await press();
  }
  await settle(page);
  await expect(page).toHaveURL("/account");
  await page.clock.runFor(450);
  expect(await opacity(), "shortly before half a second").not.toBe(ready.opacity);
  await page.clock.runFor(100);
  await expect.poll(() => look(link), "shortly after half a second").toEqual(ready);
  await link.press("Enter");
  await expect(page).toHaveURL("/account/teams/new");
  await expect(teamForm(page)).toBeVisible();
});

// No form closes on the team's page, but someone can keep tapping "Create team" until it opens.
for (const [name, tab, leadsTo] of [
  ["Manage team", "Roster", /\/manage$/],
  ["Invite players", "Roster", /\/manage$/],
  ["Add a game", "Schedule", /\/games\/new$/],
] as [string, Tab, RegExp][]) {
  test(`QUAL-1 QUAL-2 "${name}" looks disabled for half a second after a team was created, and then works`, async ({
    page,
    context,
  }) => {
    const juniper = await newAccount("Juniper");
    await putSession(context, juniper.session);
    await openWithClock(page, "/account/teams/new", teamForm(page));
    await field(page, "Team name").fill("Falcons");
    await page.clock.runFor(1000);
    await sendTeam(page).click();
    await expect(heading(page, "Falcons")).toBeVisible();
    // The tabs work right away, and switching doesn't start the pause again.
    await switchTo(page, "Schedule");
    await switchTo(page, tab);
    const link = main(page).getByRole("link", { name, exact: true });
    const disabled = await look(link);
    expect(Number(disabled.opacity), "right after the page opened").toBeLessThan(1);
    const address = page.url();
    // Each press starts the half second again.
    for (const press of [
      () => link.click({ force: true, timeout: 2000 }),
      () => link.press("Enter"),
      () => link.click({ force: true, timeout: 2000 }),
    ]) {
      await page.clock.runFor(450);
      await press();
    }
    await settle(page);
    await expect(page).toHaveURL(address);
    await page.clock.runFor(300);
    for (const one of ["Roster", "Schedule", tab] as const) await switchTo(page, one);
    await page.clock.runFor(150);
    await settle(page);
    expect(await look(link), "shortly before half a second").toEqual(disabled);
    await page.clock.runFor(100);
    await expect.poll(() => look(link), "shortly after half a second").not.toEqual(disabled);
    const ready = await look(link);
    await link.press("Enter");
    await expect(page).toHaveURL(leadsTo);
    await page.goto(managePath(address.split("/").at(-1)!.split("?")[0]));
    expect(await look(button(page, "Change team")), "the link looks like the buttons").toEqual(ready);
  });
}
