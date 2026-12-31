// The page behind "Manage team": the way there and back, and who sees what on it. See "Managing
// the team" in docs/design/schedule.md. What its buttons do is in accounts-running-a-team.spec.ts
// and accounts-teams.spec.ts, and how it looks in accounts-teams-screens.spec.ts.
import { expect } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { expectTab, newGame, tabPath } from "./games";
import { button, field, heading, main, tabTo, test } from "./pickup";
import { accountsSite } from "./sites";
import {
  addTeammates,
  askAbout,
  expectManagesAsPlayer,
  expectOthers,
  expectPlayers,
  handOver,
  joinTeam,
  linkToTeam,
  managePath,
  manageTeam,
  newTeam,
  openAs,
  removePlayer,
  sendTeam,
  storedTeams,
  teamForm,
  teamPath,
  UNAVAILABLE,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

test("TEAM-2 TEAM-4 TEAM-5 TEAM-6 TEAM-9 'Manage team' leads the captain and a player to what each can do, and back to the roster", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await addTeammates(team, 1);
  // With a game, the team's page opens on "Schedule", so the way back has to say "Roster".
  await newGame(juniper, team);
  const player = await newPerson();
  await openAs(page, juniper, tabPath(team, "Roster"));
  await openAs(player, marlowe, tabPath(team, "Roster"));
  for (const one of [page, player]) {
    await manageTeam(one).click();
    await expect(one).toHaveURL(managePath(team.id));
    await expect(heading(one, "Manage team")).toBeVisible();
    await expect(main(one)).toContainText("This team is incomplete. It needs 2 more players.");
  }

  await expectManagesAsPlayer(player);
  await expect(button(page, "Leave team")).toHaveCount(0);
  await expectOthers(page, ["Marlowe", "Player 1"]);
  await expect(field(page, "Invite link")).toHaveValue(new RegExp(`/${team.code}$`));
  await expect(main(page)).toContainText(
    /Manage team[^]*Invite players[^]*Reset invite link[^]*Players[^]*Marlowe[^]*Player 1[^]*Change team[^]*To leave the team, make someone else the captain first\.[^]*Delete team/,
    { useInnerText: true },
  );

  for (const one of [page, player]) {
    await linkToTeam(one, "Falcons").click();
    await expect(one).toHaveURL(tabPath(team, "Roster"));
    await expectTab(one, "Roster");
    // Back leads where it always does.
    await one.goBack();
    await expect(one).toHaveURL(managePath(team.id));
    await one.goBack();
    await expect(one).toHaveURL(tabPath(team, "Roster"));
    await expectTab(one, "Roster");
  }
});

test("TEAM-2 TEAM-6 QUAL-2 the way to manage the team and back works with the keyboard alone, and shows a new name", async ({
  page,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await newGame(juniper, team);
  await openAs(page, juniper, tabPath(team, "Roster"));
  const follow = async (link: ReturnType<typeof manageTeam>) => {
    await expect(link).toBeVisible();
    await page.waitForLoadState();
    await tabTo(page, link);
    await page.keyboard.press("Enter");
  };
  await follow(manageTeam(page));
  await expect(page).toHaveURL(managePath(team.id));
  // It is disabled until the page's scripts have run. Keys do nothing before that.
  await expect(button(page, "Copy invite link")).toBeEnabled();
  await tabTo(page, button(page, "Change team"));
  await page.keyboard.press("Enter");
  await field(page, "Team name").fill("Night Owls");
  await sendTeam(page).press("Enter");
  await expect(teamForm(page)).toHaveCount(0);
  await expect(linkToTeam(page, "Falcons")).toHaveCount(0);
  await expect(page).toHaveURL(managePath(team.id));
  await follow(linkToTeam(page, "Night Owls"));
  await expect(heading(page, "Night Owls")).toBeVisible();
  await expectTab(page, "Roster");
});

test("TEAM-2 TEAM-5 TEAM-7 the page for managing a team follows who is the captain, and closes for someone who was removed", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await joinTeam(aster, team.code);
  const [other, removed] = await Promise.all([newPerson(), newPerson()]);
  await Promise.all([
    openAs(page, juniper, managePath(team.id)),
    openAs(other, marlowe, managePath(team.id)),
    openAs(removed, aster, managePath(team.id)),
  ]);
  await expectManagesAsPlayer(other);
  await expectManagesAsPlayer(removed);

  await (await askAbout(page, "Marlowe", "Make captain")).click();
  await expectManagesAsPlayer(page);
  await expect(page).toHaveURL(managePath(team.id));
  await page.reload();
  await expectManagesAsPlayer(page);
  await other.reload();
  await expectOthers(other, ["Juniper", "Aster"]);
  await expect(button(other, "Leave team")).toHaveCount(0);

  await (await askAbout(other, "Aster", "Remove from team")).click();
  await expectOthers(other, ["Juniper"]);
  await expect(field(other, "Invite link")).not.toHaveValue(new RegExp(team.code));
  await removed.reload();
  await expect(main(removed)).toContainText(UNAVAILABLE);
  await expect(main(removed)).not.toContainText(/Falcons|Juniper|Marlowe/);
  await expect(button(removed, "Leave team")).toHaveCount(0);
});

test("TEAM-7 QUAL-3 someone else, a visitor and a removed player can't manage a team from its address", async ({
  page,
  context,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await removePlayer(juniper, team, "Marlowe");
  // Someone who was only the captain before keeps nothing of it.
  const old = await newTeam(aster, "Herons");
  await joinTeam(juniper, old.code);
  await handOver(aster, old, "Juniper");
  const before = await storedTeams(juniper);

  for (const account of [aster, marlowe, null]) {
    await test.step(account?.displayName ?? "a visitor", async () => {
      await context.clearCookies();
      if (account) await putSession(context, account.session);
      for (const path of [managePath(team.id), `${managePath(team.id)}?tab=roster`]) {
        await page.goto(path);
        await expect(heading(page, UNAVAILABLE)).toBeVisible();
        await expect(heading(page, "Manage team")).toHaveCount(0);
        await expect(main(page)).not.toContainText(/Falcons|Juniper/);
        for (const target of [main(page).getByRole("button"), main(page).locator("input")]) {
          await expect(target).toHaveCount(0);
        }
      }
      // The same way to sign in as on the team's page.
      const text = await main(page).innerText();
      await page.goto(teamPath(team.id));
      expect(await main(page).innerText()).toBe(text);
    });
  }
  await putSession(context, aster.session);
  await page.goto(managePath(old.id));
  await expectManagesAsPlayer(page);
  await page.goto(teamPath(old.id));
  await expectPlayers(page, [["Aster", "You"], ["Juniper", "Captain"]]);
  expect(await storedTeams(juniper)).toBe(before);
});
