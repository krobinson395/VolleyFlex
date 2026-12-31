// The dashboard at /account, and the ways to it. See "The dashboard" in
// docs/design/accounts.md. The home page's look with accounts on is in
// accounts-screens.spec.ts, and what it says when Supabase is down in accounts-session.spec.ts.
import { expect, type Locator, type Page } from "@playwright/test";
import {
  expectSignedOut,
  googleButton,
  nameField,
  newAccount,
  NOT_SIGNED_IN,
  pressGoogle,
  putSession,
  returnFromGoogle,
  signOut,
  toDashboard,
  type Account,
} from "./accounts";
import {
  answer,
  cancelGame,
  COMING,
  dayIn,
  gamePath,
  moveTeam,
  newGame,
  newGamePath,
  NOT_COMING,
  PHOENIX,
  saveAnswer,
  shown,
  startIn,
} from "./games";
import { button, field, heading, main, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  createTeamButton,
  invitePath,
  joinQuestion,
  joinTeam,
  managePath,
  newTeam,
  openAs,
  sendTeam,
  teamPath,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const NO_TEAM = "You're not on a team yet. Create one, or open the invite link from your captain.";
const colorOf = (target: Locator) =>
  target.evaluate((element) => getComputedStyle(element).backgroundColor);
const teams = (page: Page) => main(page).getByRole("listitem");

async function expectDashboard(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");
  await expect(page).toHaveTitle("Dashboard | VolleyFlex");
  await expect(toDashboard(page), "a link to the page itself").toHaveCount(0);
}
/** Checks that the page has these texts, each somewhere after the one before. */
async function expectOrder(page: Page, ...texts: string[]) {
  const seen = (await main(page).innerText()).replace(/\s+/g, " ");
  let place = 0;
  for (const text of texts) {
    const next = seen.indexOf(text, place);
    expect(next, `"${text}" in its place in: ${seen}`).toBeGreaterThan(-1);
    place = next + text.length;
  }
}

test("ACC-1 ACC-3 TEAM-1 from the home page, someone signs in on the dashboard, creates a team and finds it there", { tag: "@quick" }, async ({
  page,
  context,
}) => {
  const juniper = await newAccount("Juniper");
  await page.goto("/");
  await expect(toDashboard(page)).toBeVisible();
  await toDashboard(page).click();
  await expect(page).toHaveURL("/account");
  await expectDashboard(page);
  const google = await pressGoogle(page);
  const back = await context.newPage();
  await back.goto(await returnFromGoogle(google, juniper));
  await expect(back).toHaveURL("/account");
  await expectDashboard(back);
  await expect(main(back)).toContainText(NO_TEAM);
  await createTeamButton(back).click();
  await field(back, "Team name").fill("Falcons");
  await sendTeam(back).click();
  await expect(heading(back, "Falcons")).toBeVisible();
  await toDashboard(back).click();
  await expect(back).toHaveURL("/account");
  await expect(teams(back)).toHaveCount(1);
  await expect(teams(back)).toContainText("Falcons");
  await expect(createTeamButton(back)).toBeVisible();
});

test("PICK-1 ACC-1 the home page has 'Dashboard' under the main button for pickup, instead of 'Your account'", async ({
  page,
}) => {
  await page.goto("/");
  const start = button(page, "Start a pickup session");
  await expect(toDashboard(page)).toBeVisible();
  const [first, second] = [(await start.boundingBox())!, (await toDashboard(page).boundingBox())!];
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  expect(second.height, "as easy to tap as other buttons").toBeGreaterThanOrEqual(44);
  expect(await colorOf(toDashboard(page)), "only one main button").not.toBe(await colorOf(start));
  await expect(main(page)).not.toContainText("Your account");
  await toDashboard(page).click();
  await expectSignedOut(page);
  await page.goBack();
  await start.click();
  await expect(heading(page, "Your pickup session")).toBeVisible();
});

test("ACC-1 ACC-2 /account is called 'Dashboard' for everyone, and signing in still ends there", async ({
  newPerson,
}) => {
  const [unnamed, juniper] = await Promise.all([newAccount(), newAccount("Juniper")]);
  await newTeam(juniper);
  const cases: [who: Account | null, path: string, sees: (page: Page) => Locator][] = [
    [null, "/account", googleButton],
    [null, "/account/callback?code=wrong-code", (page) => page.getByText(NOT_SIGNED_IN, { exact: true })],
    [unnamed, "/account", nameField],
    // On one team, which isn't a reason to go anywhere else.
    [juniper, "/account/callback?code=wrong-code", (page) => heading(page, "Your account")],
  ];
  await Promise.all(
    cases.map(async ([who, path, sees]) => {
      const page = await newPerson({ baseURL: accountsSite });
      if (who) await putSession(page.context(), who.session);
      await page.goto(path);
      expect(new URL(page.url()).pathname).toBe("/account");
      await expect(sees(page)).toBeVisible();
      await expectDashboard(page);
      if (who !== juniper) return;
      expect((await page.context().request.get("/account/teams")).status(), "no page of its own").toBe(404);
      await signOut(page);
      await expectDashboard(page);
    }),
  );
});

test("ACC-2 ACC-3 TEAM-1 TEAM-4 the dashboard has invites and teams first, and the account at the bottom", async ({
  page,
  context,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const herons = await newTeam(marlowe, "Herons");
  await page.goto("/");
  const filled = await colorOf(button(page, "Start a pickup session"));

  // The button on an invite keeps it while someone signs in.
  await page.goto(invitePath(herons.code));
  await pressGoogle(page);
  const back = await context.newPage();
  const account = ["Your account", "Juniper", "Change name", "Sign out", "Delete account"];
  await openAs(back, juniper, "/account");
  await expect(joinQuestion(back, "Herons")).toBeVisible();
  await expectOrder(back, "Dashboard", "Join Herons?", "Not now", "Your teams", NO_TEAM, "Create a team", ...account);
  await button(back, "Not now").click();
  await expect(joinQuestion(back, "Herons")).toHaveCount(0);
  await back.reload();
  await expectOrder(back, "Dashboard", "Your teams", NO_TEAM, "Create a team", ...account);
  expect(await colorOf(createTeamButton(back)), "filled without a team").toBe(filled);

  await newTeam(juniper);
  await joinTeam(juniper, herons.code);
  await back.reload();
  await expect(teams(back)).toHaveCount(2);
  await expect(main(back)).not.toContainText("You're not on a team yet.");
  // Teams can be in any order here.
  for (const name of ["Falcons", "Herons"]) {
    await expectOrder(back, "Dashboard", "Your teams", name, "Create a team", ...account);
  }
  const look = await createTeamButton(back).evaluate((element) => {
    const { backgroundColor, borderTopWidth, borderTopStyle } = getComputedStyle(element);
    return { backgroundColor, isOutlined: parseFloat(borderTopWidth) > 0 && borderTopStyle !== "none" };
  });
  expect(look.backgroundColor, "not filled with teams").not.toBe(filled);
  expect(look.isOutlined).toBe(true);
  const [last, create] = [await teams(back).last().boundingBox(), await createTeamButton(back).boundingBox()];
  const gap = create!.y - (last!.y + last!.height);
  expect(gap, "right under the list").toBeGreaterThanOrEqual(0);
  expect(gap, "right under the list").toBeLessThan(48);
  await createTeamButton(back).click();
  await expect(back).toHaveURL("/account/teams/new");
});

test("ACC-3 SCH-2 PREF-1 TEAM-6 each team on the dashboard shows its next game, on the team's clock and with your own answer", async ({
  newPerson,
}) => {
  const page = await newPerson({ baseURL: accountsSite, timezoneId: "Asia/Tokyo" });
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const [falcons, herons, crows, owls] = [
    await newTeam(juniper),
    await newTeam(juniper, "Herons"),
    await newTeam(marlowe, "Crows"),
    await newTeam(juniper, "Owls"),
  ];
  await joinTeam(juniper, crows.code);
  await moveTeam(juniper, herons, PHOENIX);
  // Late in the evening, which is another day in Tokyo.
  const late = { day: dayIn(6), time: "21:30" };
  const [atFalcons, atHerons, atCrows] = [
    await newGame(juniper, falcons, { ...late, location: "Main gym", opponent: "Night Owls" }),
    await newGame(juniper, herons, { ...late, location: "Side gym" }),
    await newGame(marlowe, crows, { ...late, location: "Old gym" }),
  ];
  // None of these is the next one.
  await newGame(juniper, falcons, { day: dayIn(9), location: "Later gym" });
  await cancelGame(marlowe, await newGame(marlowe, crows, { day: dayIn(5), location: "Off gym" }));
  await startIn(-1, await newGame(juniper, owls, { location: "Past gym" }));
  await saveAnswer(juniper, atFalcons, COMING);
  await saveAnswer(juniper, atHerons, NOT_COMING);
  await saveAnswer(marlowe, atCrows, COMING);

  await openAs(page, juniper, "/account");
  // The names of the teams, because "Night Owls" is there too.
  const team = (name: string) =>
    teams(page).filter({ has: page.getByRole("link", { name, exact: true }) });
  const answers = ["You're coming", "You're not coming", "You haven't answered"];
  const cases = [
    { team: falcons, game: atFalcons, zone: undefined, says: "You're coming" },
    { team: herons, game: atHerons, zone: PHOENIX, says: "You're not coming" },
    { team: crows, game: atCrows, zone: undefined, says: "You haven't answered" },
  ];
  for (const { team: one, game, zone, says } of cases) {
    const item = team(one.name);
    await expect(item).toHaveCount(1);
    await expect(item).toContainText("Next game");
    await expect(item).toContainText(game.location);
    await expect(item).toContainText(game.opponent ? "vs. Night Owls" : /^(?!.*vs\.)/);
    for (const text of answers) {
      if (text === says) await expect(item, one.name).toContainText(text);
      else await expect(item, one.name).not.toContainText(text);
    }
    await expect(item.getByRole("link", { name: one.name, exact: true })).toHaveAttribute("href", teamPath(one.id));
    await expect(item.getByRole("link", { name: shown(game, zone) })).toHaveAttribute("href", gamePath(one, game.id));
  }
  await expect(team("Owls")).toContainText("No games coming up");
  await expect(team("Owls")).not.toContainText(/Next game|haven't answered/);
  await expect(main(page)).not.toContainText(/Later gym|Off gym|Past gym/);

  // Answering from here, and seeing it here afterwards.
  await team("Crows").getByRole("link", { name: shown(atCrows) }).click();
  await expect(page).toHaveURL(gamePath(crows, atCrows.id));
  await answer(page, NOT_COMING);
  await toDashboard(page).click();
  await expect(page).toHaveURL("/account");
  await expect(team("Crows")).toContainText("You're not coming");
  await team("Crows").getByRole("link", { name: "Crows", exact: true }).click();
  await expect(page).toHaveURL(teamPath(crows.id));
});

test("ACC-3 TEAM-6 SCH-2 the dashboard names the time zones once the teams have different ones, as on the page of a game", async ({
  page,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const [falcons, herons, owls] = [
    await newTeam(juniper),
    await newTeam(marlowe, "Herons"),
    await newTeam(juniper, "Owls"),
  ];
  await joinTeam(juniper, herons.code);
  const atFalcons = await newGame(juniper, falcons);
  const atHerons = await newGame(marlowe, herons);
  const item = (name: string) =>
    teams(page).filter({ has: page.getByRole("link", { name, exact: true }) });
  await openAs(page, juniper, "/account");
  await expect(item("Herons")).toContainText("Next game");
  await expect(main(page), "with one time zone").not.toContainText("Time zone");

  // Also if the team that differs has no games. Marlowe is only on one team.
  for (const [captain, team, zone] of [
    [juniper, owls, PHOENIX],
    [marlowe, herons, "America/Mexico_City"],
  ] as const) {
    await moveTeam(captain, team, zone);
    await page.goto("/account");
    await expect(item("Owls")).toContainText("No games coming up");
    await expect(item("Owls")).not.toContainText("Time zone");
    for (const [one, game] of [[falcons, atFalcons], [herons, atHerons]] as const) {
      await page.goto(gamePath(one, game.id));
      const [named] = /Time zone: .+/.exec(await main(page).innerText())!;
      await page.goto("/account");
      await expect(item(one.name), `${one.name} after ${team.name} moved`).toContainText(named);
    }
  }
  await expect(item("Herons")).toContainText("Time zone: America/Mexico City");
  await openAs(page, marlowe, "/account");
  await expect(item("Herons")).toContainText("Next game");
  await expect(main(page), "for someone with one team").not.toContainText("Time zone");

  // The same one again, in all of them.
  await moveTeam(juniper, owls, "America/Denver");
  await moveTeam(marlowe, herons, "America/Denver");
  await openAs(page, juniper, "/account");
  await expect(item("Herons")).toContainText("Next game");
  await expect(main(page)).not.toContainText("Time zone");
});

test("ACC-3 TEAM-7 every other account page has the link 'Dashboard' at the top", async ({ page, context }) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const [team, others] = [await newTeam(juniper), await newTeam(marlowe, "Herons")];
  const game = await newGame(juniper, team);
  const check = async (path: string) => {
    await page.goto(path);
    await expect.soft(toDashboard(page), path).toHaveAttribute("href", "/account");
    await expect.soft(main(page).getByRole("link", { name: "Your account", exact: true }), path).toHaveCount(0);
    const title = await page.getByRole("heading", { level: 1 }).boundingBox();
    const link = await toDashboard(page).boundingBox({ timeout: 1000 }).catch(() => null);
    expect.soft(link?.y, `${path}: above the heading`).toBeLessThan(title!.y);
  };
  await putSession(context, juniper.session);
  for (const path of [
    "/account/teams/new",
    teamPath(team.id),
    managePath(team.id),
    newGamePath(team),
    gamePath(team, game.id),
    teamPath(others.id),
    invitePath(others.code),
  ]) {
    await check(path);
  }
  await context.clearCookies();
  await check(invitePath(others.code));
  await toDashboard(page).click();
  await expect(page).toHaveURL("/account");
});
