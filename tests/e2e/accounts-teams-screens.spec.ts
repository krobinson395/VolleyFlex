// How the pages for teams and invites look in each of their states, on a phone.
import { expect, type Page } from "@playwright/test";
import { nameField, newAccount, openAccount, pressGoogle } from "./accounts";
import {
  button,
  expectFieldError,
  expectFitsLargeText,
  expectScreenPasses,
  field,
  heading,
  main,
  test,
} from "./pickup";
import { accountsSite } from "./sites";
import {
  addTeammates,
  askToReset,
  FULL,
  INVITED,
  invitePath,
  joinQuestion,
  joinTeam,
  newTeam,
  openAs,
  sendTeam,
  teamPath,
  UNAVAILABLE,
  WRONG_LINK,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "One column at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

// 40 characters with nowhere to break the line.
const longTeam = "Wimberlodaquintafrosselmarupindevotalkee";
const longName = "Quillonamberstavidorwexlimaturnepodrisha";

for (const colorScheme of ["light", "dark"] as const) {
  const check = async (page: Page, screen: string) => {
    await expect(page).toHaveTitle(/\S \| VolleyFlex$/);
    await expect(page.locator("title")).toHaveCount(1);
    await expectScreenPasses(page, colorScheme, screen);
    // Colors make no difference to this one.
    if (colorScheme === "light") await expectFitsLargeText(page, screen);
  };

  test(`TEAM-3 TEAM-4 TEAM-7 QUAL-1 QUAL-2 everyone who opens an invite sees what fits them, in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const first = await newPerson({ colorScheme });
    const [captain, starting, invited, player] = await Promise.all(
      [longName, null, "Marlowe", "Aster"].map(newAccount),
    );
    const [team, full] = await Promise.all([newTeam(captain, longTeam), newTeam(captain)]);
    await Promise.all([joinTeam(player, team.code), addTeammates(full, 13)]);
    const path = invitePath(team.code);

    await first.goto(path);
    await expect(heading(first, INVITED)).toBeVisible();
    await expect(main(first)).toContainText("open this link in Safari or Chrome");
    await check(first, "An invite before signing in");
    await pressGoogle(first);

    // The first one is still busy looking for Google.
    const page = await first.context().newPage();
    await openAs(page, starting, path);
    await expect(nameField(page)).toBeVisible();
    await expect(button(page, "Join team")).toHaveCount(0);
    await check(page, "An invite before choosing a name");

    await openAs(page, invited, path);
    await expect(joinQuestion(page, longTeam)).toBeVisible();
    await expect(main(page)).toContainText(`Captain: ${longName}`);
    await expect(main(page)).toContainText("Your teammates will see your name, Marlowe.");
    await expect(button(page, "Join team")).toBeVisible();
    await check(page, "An invite");
    // The Google button kept it.
    await openAccount(page);
    await expect(joinQuestion(page, longTeam)).toBeVisible();
    await expect(button(page, "Not now")).toBeVisible();
    await check(page, "The account page with an invite");

    await page.goto(invitePath(full.code));
    for (const text of ["Falcons", `Captain: ${longName}`, FULL]) {
      await expect(main(page)).toContainText(text);
    }
    await expect(button(page, "Join team")).toHaveCount(0);
    await check(page, "An invite to a full team");

    await page.goto(invitePath("no-such-code"));
    await expect(main(page)).toContainText(WRONG_LINK);
    await expect(button(page, "Join team")).toHaveCount(0);
    await check(page, "A wrong invite");

    await openAs(page, player, path);
    await expect(main(page)).toContainText("You're already on this team");
    await expect(main(page).locator(`a[href="${teamPath(team.id)}"]`)).toBeVisible();
    await expect(button(page, "Join team")).toHaveCount(0);
    await check(page, "An invite to someone on the team");
  });

  test(`TEAM-1 TEAM-3 TEAM-7 QUAL-1 QUAL-2 a team's pages fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const [captain, player, outsider] = await Promise.all(
      [longName, "Marlowe", "Aster"].map(newAccount),
    );
    await openAs(page, captain, "/account/teams/new");
    await expect(field(page, "Team name")).toBeVisible();
    await sendTeam(page).click();
    await expectFieldError(field(page, "Team name"));
    await check(page, "The form for a new team with a mistake");

    const team = await newTeam(captain, longTeam);
    await Promise.all([joinTeam(player, team.code), addTeammates(team, 2)]);
    await openAccount(page);
    await expect(main(page)).toContainText(longTeam);
    await expect(main(page)).toContainText("4 players");
    await check(page, "The account page with a team");

    await page.goto(teamPath(team.id));
    // One player, not "1 more players".
    await expect(main(page)).toContainText(/It needs 1 more player\./);
    await expect(main(page)).toContainText(
      "Anyone with this link can see your name and join, until the team has 14 players or you reset the link.",
    );
    await askToReset(page);
    await check(page, "The team's page for the captain, before resetting the link");
    await button(page, "Keep it").click();
    await button(page, "Change team").click();
    await expect(field(page, "Team name")).toHaveValue(longTeam);
    await check(page, "The form for changing a team");

    await addTeammates(team, 1);
    await openAs(page, player, teamPath(team.id));
    await expect(heading(page, longTeam)).toBeVisible();
    await expect(main(page)).not.toContainText(/incomplete|is full/);
    await addTeammates(team, 9);
    await page.reload();
    await expect(main(page)).toContainText("This team is full.");
    await check(page, "The page of a full team for a player");

    await openAs(page, outsider, teamPath(team.id));
    await expect(main(page)).toContainText(UNAVAILABLE);
    await check(page, "The page of a team for someone else");
  });
}
