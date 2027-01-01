// The dashboard at /account, and the ways to it. See "The dashboard" in
// docs/design/accounts.md. The home page's look with accounts on is in
// accounts-screens.spec.ts, and what it says when Supabase is down in accounts-session.spec.ts.
import { expect, type Page } from "@playwright/test";
import { newAccount, pressGoogle, returnFromGoogle, toDashboard } from "./accounts";
import {
  answer,
  cancelGame,
  COMING,
  dayIn,
  gamePath,
  moveTeam,
  newGame,
  NOT_COMING,
  PHOENIX,
  saveAnswer,
  shown,
  startIn,
} from "./games";
import { field, heading, main, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  createTeamButton,
  joinTeam,
  newTeam,
  openAs,
  openTeamForm,
  sendTeam,
  teamPath,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const NO_TEAM = "You're not on a team yet. Create one, or open the invite link from your captain.";
const teams = (page: Page) => main(page).getByRole("listitem");

async function expectDashboard(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");
  await expect(page).toHaveTitle("Dashboard | VolleyFlex");
  await expect(toDashboard(page), "a link to the page itself").toHaveCount(0);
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
  await openTeamForm(back);
  await field(back, "Team name").fill("Falcons");
  await sendTeam(back).click();
  await expect(heading(back, "Falcons")).toBeVisible();
  await toDashboard(back).click();
  await expect(back).toHaveURL("/account");
  await expect(teams(back)).toHaveCount(1);
  await expect(teams(back)).toContainText("Falcons");
  await expect(createTeamButton(back)).toBeVisible();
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
