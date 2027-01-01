// How the pages for teams and invites look in each of their states, on a phone.
import { expect, type Page } from "@playwright/test";
import { nameField, newAccount, openAccount, openProfile, pressGoogle, PROFILE } from "./accounts";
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
  askAbout,
  askToDelete,
  askToDeleteAccount,
  askToLeave,
  askToReset,
  expectDeleted,
  FULL,
  INVITED,
  invitePath,
  joinQuestion,
  joinTeam,
  manage,
  managePath,
  manageTeam,
  newTeam,
  openAs,
  sendTeam,
  teamPath,
  UNAVAILABLE,
  wordField,
  WRONG_LINK,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "One column at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

// 40 characters with nowhere to break the line.
const longTeam = "Wimberlodaquintafrosselmarupindevotalkee";
const longName = "Quillonamberstavidorwexlimaturnepodrisha";

for (const colorScheme of ["light", "dark"] as const) {
  // Pages need a clock that can be moved for this.
  const check = async (page: Page, screen: string) => {
    // Contrast doesn't count for what looks disabled, so this waits until nothing does.
    await page.clock.runFor(1000);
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

    // For every page in the same browser.
    await first.clock.install();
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

  test(`ACC-4 TEAM-1 TEAM-3 TEAM-4 TEAM-9 QUAL-1 QUAL-2 a small team's pages fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    // Buttons that just appeared wait for half a second. This is quicker.
    await page.clock.install();
    const skipPause = () => page.clock.runFor(1000);
    const [captain, player] = await Promise.all([longName, "Marlowe"].map(newAccount));
    await openAs(page, captain, "/account/teams/new");
    await expect(field(page, "Team name")).toBeVisible();
    await sendTeam(page).click();
    await expectFieldError(field(page, "Team name"));
    await check(page, "The form for a new team with a mistake");

    const team = await newTeam(captain, longTeam);
    await page.goto(managePath(team.id));
    await expect(main(page)).toContainText("You're the only player. To leave, delete the team.");
    await expect(button(page, "Manage")).toHaveCount(0);
    await skipPause();
    const send = await askToDelete(page, longTeam, "remove");
    await skipPause();
    await send.click();
    await expectFieldError(wordField(page));
    await expect(main(page)).not.toContainText("all 1 player");
    await check(page, "The page of a captain alone, with a mistake in the form for deleting the team");

    await Promise.all([joinTeam(player, team.code), addTeammates(team, 2)]);
    await openAccount(page);
    await expect(main(page)).toContainText(longTeam);
    await expect(main(page)).toContainText("4 players");
    await check(page, "The account page with a team");
    await openProfile(page);
    await button(page, "Delete account").click();
    await expect(main(page)).toContainText("and then you can delete your account.");
    await check(page, "The account page of a captain who wants to delete their account");

    // One player, not "1 more players".
    for (const path of [teamPath, managePath]) {
      await page.goto(path(team.id));
      await expect(main(page)).toContainText(/It needs 1 more player\./);
    }
    await expect(main(page)).toContainText(
      "Anyone with this link can see your name and join, until the team has 14 players or you reset the link.",
    );
    await askToReset(page);
    await check(page, "The page for managing a team, before resetting the link");
    await button(page, "Keep it").click();
    await skipPause();
    await button(page, "Change team").click();
    await expect(field(page, "Team name")).toHaveValue(longTeam);
    await check(page, "The form for changing a team");
  });

  test(`ACC-4 TEAM-2 TEAM-3 TEAM-5 TEAM-7 QUAL-1 QUAL-2 a full team's pages, and those after deleting an account, fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    await page.clock.install();
    const skipPause = () => page.clock.runFor(1000);
    const [captain, player, outsider] = await Promise.all(
      [longName, "Marlowe", "Aster"].map(newAccount),
    );
    const team = await newTeam(captain, longTeam);
    await Promise.all([joinTeam(player, team.code), addTeammates(team, 3)]);
    await openAs(page, player, teamPath(team.id));
    await expect(heading(page, longTeam)).toBeVisible();
    await expect(main(page)).not.toContainText(/incomplete|is full/);
    await addTeammates(team, 9, longName);
    await page.reload();
    await expect(main(page)).toContainText("This team is full.");
    await check(page, "The page of a full team");
    await manageTeam(page).click();
    await expect(heading(page, "Manage team")).toBeVisible();
    await expect(main(page)).toContainText("This team is full.");
    await skipPause();
    await askToLeave(page, longTeam);
    await check(page, "The page for managing a full team for a player, before leaving it");

    await openAs(page, captain, managePath(team.id));
    const last = `${longName.slice(0, 37)} 9`;
    await expect(button(page, "Manage")).toHaveCount(13);
    // At twice the text size too.
    const distances = await main(page).evaluate((page) => {
      const root = document.documentElement;
      const all = [...page.querySelectorAll("button")].filter((one) => one.textContent === "Manage");
      return ["", "200%"].map((size) => {
        root.style.fontSize = size;
        const list = all[0].closest("ul")!.getBoundingClientRect().right;
        const found = all.map((one) => Math.round(list - one.getBoundingClientRect().right));
        root.style.fontSize = "";
        return [...new Set(found)];
      });
    });
    expect.soft(distances, "how far each Manage is from the right edge").toEqual([[0], [0]]);
    await skipPause();
    await manage(page, last);
    await check(page, "The page for managing a full team, with the choices for a player");
    await skipPause();
    await askAbout(page, last, "Remove from team");
    await check(page, "The page for managing a full team, before removing a player");

    await openAs(page, outsider, teamPath(team.id));
    await expect(main(page)).toContainText(UNAVAILABLE);
    await check(page, "The page of a team for someone else");
    await page.goto(managePath(team.id));
    await expect(main(page)).toContainText(UNAVAILABLE);
    await check(page, "The page for managing a team for someone else");

    await openAs(page, player, PROFILE);
    const erase = await askToDeleteAccount(page, "remove");
    await skipPause();
    await erase.click();
    await expectFieldError(wordField(page));
    await check(page, "The form for deleting an account, with a mistake");
    await wordField(page).fill("delete");
    await erase.click();
    await expectDeleted(page);
    await check(page, "The page after deleting an account");
  });
}
