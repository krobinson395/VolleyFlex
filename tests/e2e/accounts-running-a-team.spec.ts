// Leaving a team, removing a player, handing over the captain role and deleting the team.
// See docs/design/running-a-team.md. What the database refuses is in
// supabase/tests/accounts_running_a_team.test.sql.
import { expect, type Locator, type Page } from "@playwright/test";
import { newAccount, openAccount, putSession, type Account } from "./accounts";
import { connectionProblem, loseNextAnswer, openWithClock, press } from "./breaking";
import {
  button,
  expectFieldError,
  expectFocusKept,
  field,
  heading,
  main,
  runAsOwner,
  test,
  told,
} from "./pickup";
import { accountsSite } from "./sites";
import {
  addTeammates,
  askAbout,
  askToDelete,
  askToLeave,
  askToReset,
  callAs,
  deleteTeam,
  expectAsked,
  expectMaybeReset,
  expectPlayers,
  handOver,
  invitePath,
  joinTeam,
  leaveTeam,
  manageButton,
  newTeam,
  openAs,
  removePlayer,
  runAs,
  sendTeam,
  storedTeams,
  teamPath,
  UNAVAILABLE,
  wordField,
  WRONG_LINK,
  type Team,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite });

const NO_TEAM = "You're not on a team yet.";
const ALONE = "You're the only player. To leave, delete the team.";

test("TEAM-2 TEAM-5 a captain hands the team over and then leaves it", { tag: "@quick" }, async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const other = await newPerson();
  await Promise.all([
    openAs(page, juniper, teamPath(team.id)),
    openAs(other, marlowe, teamPath(team.id)),
  ]);
  await expect(main(page)).toContainText("To leave the team, make someone else the captain first.");
  await expect(manageButton(page, "Juniper")).toHaveCount(0);
  await expect(button(page, "Leave team")).toHaveCount(0);
  await (await askAbout(page, "Marlowe", "Make captain")).click();
  await expectPlayers(page, [["Juniper", "You"], ["Marlowe", "Captain"]]);
  for (const name of ["Manage", "Reset invite link", "Delete team"]) {
    await expect(button(page, name)).toHaveCount(0);
  }
  await expect(field(page, "Invite link")).toHaveCount(0);

  await (await askToLeave(page, "Falcons")).click();
  await expect(page).toHaveURL("/account");
  await expect(main(page)).toContainText(NO_TEAM);

  await other.getByRole("link", { name: "Refresh", exact: true }).click();
  await expectPlayers(other, [["Marlowe", "Captain", "You"]]);
  await expect(main(other)).toContainText(ALONE);
  await expect(button(other, "Manage")).toHaveCount(0);
  await expect(field(other, "Invite link")).toHaveValue(new RegExp(`/${team.code}$`));
});

test("TEAM-2 TEAM-5 TEAM-9 QUAL-2 removing, deleting, handing over and leaving all work with the keyboard alone", async ({
  page,
  context,
  newPerson,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const [team, staying] = await Promise.all([newTeam(juniper), newTeam(juniper, "Night Owls")]);
  await joinTeam(marlowe, team.code);
  await joinTeam(aster, team.code);
  await addTeammates(team, 1);
  await joinTeam(marlowe, staying.code);
  const removed = await newPerson();
  await openAs(removed, marlowe, teamPath(team.id));
  await expect(heading(removed, "Falcons")).toBeVisible();

  const hasFocus = () => expect(main(page).locator(":focus")).toHaveCount(1);
  // Buttons that just appeared wait for a second.
  const pressNext = async (name: string) => {
    await page.clock.runFor(1000);
    await press(page, name);
  };
  const manageMarlowe = async () => {
    await page.clock.runFor(1000);
    await manageButton(page, "Marlowe").press("Enter");
    await expect(button(page, "Make captain")).toBeVisible();
    await hasFocus();
  };
  await putSession(context, juniper.session);
  await openWithClock(page, teamPath(team.id), button(page, "Copy invite link"));

  const before = await storedTeams(juniper);
  await manageMarlowe();
  await press(page, "Cancel");
  await expect(manageButton(page, "Marlowe")).toBeFocused();
  await expect(button(page, "Make captain")).toHaveCount(0);
  await manageMarlowe();
  await pressNext("Remove from team");
  await expectAsked(page, "Marlowe", "Remove from team");
  await hasFocus();
  await press(page, "Cancel");
  await expect(manageButton(page, "Marlowe")).toBeFocused();
  await expect(button(page, "Make captain")).toHaveCount(0);
  expect(await storedTeams(juniper)).toBe(before);
  await manageMarlowe();
  await pressNext("Remove from team");
  await pressNext("Yes, remove");
  await expectPlayers(page, [["Juniper", "Captain", "You"], ["Aster"], ["Player 1"]]);
  await expectFocusKept(page);
  await expect(field(page, "Invite link")).not.toHaveValue(new RegExp(team.code));

  await removed.getByRole("link", { name: "Refresh", exact: true }).click();
  await expect(main(removed)).toContainText(UNAVAILABLE);
  await removed.goto(invitePath(team.code));
  await expect(main(removed)).toContainText(WRONG_LINK);
  await openAccount(removed);
  await expect(main(removed)).toContainText("Night Owls");
  await expect(main(removed)).not.toContainText("Falcons");

  const others = await storedTeams(marlowe);
  await pressNext("Delete team");
  // There are no games yet, so it doesn't mention them.
  await expect(main(page)).toContainText(
    "This permanently deletes Falcons for all 3 players. It can't be undone.",
  );
  await hasFocus();
  await wordField(page).fill("deleted");
  await page.clock.runFor(1000);
  await wordField(page).press("Enter");
  await expectFieldError(wordField(page));
  await expect(wordField(page)).toHaveValue("deleted");
  await hasFocus();
  await press(page, "Keep the team");
  await expect(wordField(page)).toHaveCount(0);
  await hasFocus();
  await pressNext("Delete team");
  await wordField(page).fill("Delete");
  await page.clock.runFor(1000);
  await wordField(page).press("Enter");
  // Focus can start at the top there, as on any page that was just opened.
  await expect(page).toHaveURL("/account");
  await expect(main(page)).toContainText("Night Owls");
  await expect(main(page)).not.toContainText("Falcons");
  expect(await storedTeams(aster), "nobody is on the deleted team").toBe("");
  expect(await storedTeams(juniper), "the other team is the same").toBe(others);

  await page.clock.runFor(1000);
  await page.getByRole("link", { name: "Night Owls", exact: true }).press("Enter");
  await expect(button(page, "Copy invite link")).toBeVisible();
  await manageMarlowe();
  await pressNext("Make captain");
  await expectAsked(page, "Marlowe", "Make captain");
  await hasFocus();
  await pressNext("Yes, hand over");
  await expectPlayers(page, [["Juniper", "You"], ["Marlowe", "Captain"]]);
  await expectFocusKept(page);
  await pressNext("Leave team");
  await hasFocus();
  await press(page, "Stay");
  await expect(button(page, "Yes, leave")).toHaveCount(0);
  await hasFocus();
  await pressNext("Leave team");
  await pressNext("Yes, leave");
  await expect(page).toHaveURL("/account");
  await expect(main(page)).toContainText(NO_TEAM);
});

/** Whether a word's first letter is drawn to the left of its last one. */
const isWordForwards = (place: Locator, word: string) =>
  place.evaluate((root, word) => {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const start = texts.currentNode.textContent!.indexOf(word);
      if (start < 0) continue;
      const [first, last] = [start, start + word.length - 1].map((at) => {
        const letter = document.createRange();
        letter.setStart(texts.currentNode, at);
        letter.setEnd(texts.currentNode, at + 1);
        return letter.getBoundingClientRect().left;
      });
      return first < last;
    }
    throw new Error(`"${word}" isn't there`);
  }, word);

/** Opens a page for each of these at once, all in the same browser. */
const openEach = <One>(page: Page, all: One[], steps: (page: Page, one: One) => Promise<void>) =>
  Promise.all(all.map(async (one) => steps(await page.context().newPage(), one)));

test("TEAM-1 TEAM-2 TEAM-5 TEAM-9 an answer that comes too late changes nothing, and the page shows how things are now", async ({
  page,
}) => {
  // The mark in front would turn around everything after it, if nothing stopped it.
  const backwards = "\u202eAster";
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", backwards].map(newAccount));
  await runAs(aster, "select public.create_team('Team ' || n, 'America/Denver') from generate_series(1, 10) n");
  await putSession(page.context(), juniper.session);

  const marloweIsGone = (page: Page) =>
    expectPlayers(page, [["Juniper", "Captain", "You"], ["Aster"]]);
  const isPlayer = async (page: Page) => {
    await expectPlayers(page, [["Juniper", "You"], ["Marlowe", "Captain"], ["Aster"]]);
    await expect(button(page, "Leave team")).toBeVisible();
    await expect(button(page, "Manage")).toHaveCount(0);
  };
  const isUnavailable = (page: Page) => expect(main(page)).toContainText(UNAVAILABLE);
  const remove = (page: Page) => askAbout(page, "Marlowe", "Remove from team");
  const makeCaptain = (page: Page) => askAbout(page, "Marlowe", "Make captain");
  const erase = (page: Page) => askToDelete(page, "Falcons", "delete");
  const leave = (page: Page) => askToLeave(page, "Falcons");
  const resetLink = async (page: Page) => {
    await askToReset(page);
    return button(page, "Yes, reset it");
  };
  const changeTeam = async (page: Page) => {
    await button(page, "Change team").click();
    await field(page, "Team name").fill("Herons");
    return sendTeam(page);
  };
  const juniperHandsOver = (team: Team) => handOver(juniper, team, "Marlowe");
  type Case = [
    captain: Account,
    ask: (page: Page) => ReturnType<typeof askAbout>,
    meanwhile: (team: Team) => Promise<unknown>,
    now: (page: Page) => Promise<void>,
  ];
  const cases: Case[] = [
    [juniper, remove, (team) => leaveTeam(marlowe, team), marloweIsGone],
    [juniper, makeCaptain, (team) => leaveTeam(marlowe, team), marloweIsGone],
    [juniper, remove, juniperHandsOver, isPlayer],
    [juniper, erase, juniperHandsOver, isPlayer],
    [juniper, resetLink, juniperHandsOver, isPlayer],
    [juniper, changeTeam, juniperHandsOver, isPlayer],
    [juniper, erase, (team) => deleteTeam(juniper, team), isUnavailable],
    [marlowe, leave, (team) => removePlayer(marlowe, team, "Juniper"), isUnavailable],
    [
      marlowe,
      leave,
      (team) => handOver(marlowe, team, "Juniper"),
      async (page) => {
        await expect(button(page, "Delete team")).toBeVisible();
        await expect(manageButton(page, "Marlowe")).toBeVisible();
      },
    ],
    [
      juniper,
      (page) => askAbout(page, backwards, "Make captain"),
      async () => {},
      async (page) => {
        const message = told(
          page,
          `${backwards} already leads 10 teams, and that's the most one person can lead.`,
        );
        await expect(message).toBeVisible();
        expect.soft(await isWordForwards(message, "already"), "the message reads forwards").toBe(true);
      },
    ],
  ];
  await openEach(page, cases, async (one, [captain, ask, meanwhile, now]) => {
    const team = await newTeam(captain);
    await joinTeam(captain === juniper ? marlowe : juniper, team.code);
    await joinTeam(aster, team.code);
    await one.goto(teamPath(team.id));
    const yes = await ask(one);
    await meanwhile(team);
    const stored = () => runAsOwner(`select t.*, m.* from public.teams t
      join public.team_members m on m.team_id = t.id where t.id = '${team.id}' order by m.user_id`);
    const before = await stored();
    await yes.click();
    await now(one);
    await expectFocusKept(one);
    expect(await stored()).toBe(before);
  });
});

test("TEAM-2 TEAM-5 TEAM-9 when an answer gets lost, trying again is safe", async ({ page }) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  await putSession(page.context(), juniper.session);
  const [removing, handingOver, deleting, leaving] = await Promise.all(
    [juniper, juniper, juniper, marlowe].map((captain) => newTeam(captain)),
  );
  await Promise.all([
    ...[removing, handingOver].map(({ code }) => joinTeam(marlowe, code)),
    joinTeam(juniper, leaving.code),
  ]);
  const players = ({ id }: Team) =>
    runAsOwner(`select user_id from public.team_members where team_id = '${id}'`);

  const open = async ({ id }: Team) => {
    const one = await page.context().newPage();
    await one.goto(teamPath(id));
    return one;
  };
  await Promise.all([
    test.step("removing", async () => {
      const one = await open(removing);
      const yes = await askAbout(one, "Marlowe", "Remove from team");
      await loseNextAnswer(one);
      await yes.click();
      await expectMaybeReset(one, juniper);
      expect(await players(removing)).toBe(juniper.id);
      const { inviteCode } = await callAs(juniper, "get_team", { p_team_id: removing.id });
      expect(inviteCode).not.toBe(removing.code);
      if (!(await yes.isVisible())) await askAbout(one, "Marlowe", "Remove from team");
      await yes.click();
      await expectPlayers(one, [["Juniper", "Captain", "You"]]);
      // It wasn't reset again.
      await expect(field(one, "Invite link")).toHaveValue(new RegExp(`/${inviteCode}$`));
    }),
    test.step("handing over", async () => {
      const one = await open(handingOver);
      const yes = await askAbout(one, "Marlowe", "Make captain");
      await loseNextAnswer(one);
      await yes.click();
      await expect(connectionProblem(one)).toBeVisible();
      await yes.click();
      await expectPlayers(one, [["Juniper", "You"], ["Marlowe", "Captain"]]);
    }),
    ...(
      [
        ["deleting", deleting, (one: Page) => askToDelete(one, "Falcons", " delete ")],
        ["leaving", leaving, (one: Page) => askToLeave(one, "Falcons")],
      ] as const
    ).map(([what, team, ask]) =>
      test.step(what, async () => {
        const one = await open(team);
        const yes = await ask(one);
        await loseNextAnswer(one);
        await yes.click();
        await expect(connectionProblem(one)).toBeVisible();
        expect(await players(team)).toBe(what === "deleting" ? "" : marlowe.id);
        await yes.click();
        await expect(heading(one, "Your account")).toBeVisible();
        await expect(one).toHaveURL("/account");
      }),
    ),
    // Giving up shows whether it had worked.
    ...(
      [
        [juniper, (one: Page) => askAbout(one, "Marlowe", "Remove from team"), "Cancel", ALONE],
        [juniper, (one: Page) => askToDelete(one, "Falcons", "delete"), "Keep the team", UNAVAILABLE],
        [marlowe, (one: Page) => askToLeave(one, "Falcons"), "Stay", UNAVAILABLE],
      ] as const
    ).map(([captain, ask, no, now]) =>
      test.step(no, async () => {
        const team = await newTeam(captain);
        await joinTeam(captain === juniper ? marlowe : juniper, team.code);
        const one = await open(team);
        const yes = await ask(one);
        await loseNextAnswer(one);
        await yes.click();
        await expect(told(one, /./)).toBeVisible();
        await button(one, no).click();
        await expect.soft(main(one), `${no}, after a lost answer`).toContainText(now);
      }),
    ),
  ]);
});

test("TEAM-1 TEAM-2 TEAM-5 TEAM-9 two things at the same moment never break the rules for a captain", async () => {
  const [juniper, marlowe, aster, bramble] = await Promise.all(
    ["Juniper", "Marlowe", "Aster", "Bramble"].map(newAccount),
  );
  await Promise.all(
    [aster, bramble].map((one) =>
      runAs(one, "select public.create_team('Team ' || n, 'America/Denver') from generate_series(1, 9) n"),
    ),
  );
  /** What the database refuses, or "done". */
  const outcome = async (account: Account, statements: string) => {
    try {
      await runAs(account, statements);
      return "done";
    } catch (error) {
      return /ERROR: +(\w+)/.exec(String(error))?.[1];
    }
  };

  const gone = "";
  const cases: [first: string, second: string, refusal: string, after: string][] = [
    ["Juniper hands over to Marlowe", "Marlowe leaves", "is_captain", "Juniper, Marlowe (captain)"],
    ["Marlowe leaves", "Juniper hands over to Marlowe", "player_unavailable", "Juniper (captain)"],
    ["Juniper removes Marlowe", "Juniper hands over to Marlowe", "player_unavailable", "Juniper (captain)"],
    ["Juniper hands over to Marlowe", "Juniper removes Marlowe", "team_unavailable", "Juniper, Marlowe (captain)"],
    ["Marlowe joins", "Juniper deletes", "done", gone],
    ["Juniper deletes", "Marlowe joins", "invite_unavailable", gone],
    // Both lead 9 teams.
    ["Juniper hands over to Aster", "Aster creates", "too_many_teams", "Aster (captain), Juniper"],
    ["Bramble creates", "Juniper hands over to Bramble", "too_many_teams", "Bramble, Juniper (captain)"],
  ];
  await Promise.all(
    cases.map(async ([first, second, refusal, after]) => {
      const { id, code } = await newTeam(juniper);
      const people = new Map([juniper, marlowe, aster, bramble].map((one) => [one.displayName!, one]));
      const both = `${first} ${second}`;
      const other = [...people.keys()].find((name) => name !== "Juniper" && both.includes(name))!;
      if (!both.includes("joins")) await joinTeam(people.get(other)!, code);
      const { players } = await callAs(juniper, "get_team", { p_team_id: id });
      const args = `'${id}', '${players[1]?.id}'`;
      const act = (what: string, before: string, afterwards: string) => {
        const [who, does] = what.split(" ");
        const call = {
          hands: `hand_over_team(${args})`,
          removes: `remove_player(${args})`,
          leaves: `leave_team('${id}')`,
          deletes: `delete_team('${id}')`,
          joins: `join_team('${code}')`,
          creates: "create_team('Herons', 'America/Denver')",
        }[does];
        return outcome(people.get(who)!, `${before}; select public.${call}; ${afterwards}`);
      };
      // The second starts when the first has done its work, and before that is stored.
      const lock = `hashtext('${id}')`;
      const outcomes = await Promise.all([
        act(first, "select 1", `select pg_advisory_xact_lock(${lock}); select pg_sleep(0.5)`),
        act(
          second,
          `do $$ begin
            for i in 1..100 loop
              exit when not pg_try_advisory_lock(${lock});
              perform pg_advisory_unlock(${lock});
              perform pg_sleep(0.02);
            end loop;
          end $$`,
          "select 1",
        ),
      ]);
      expect.soft(outcomes, `${first}, and then ${second}`).toEqual(["done", refusal]);
      const stored = await runAsOwner(`
        select string_agg(p.display_name || case when p.user_id = t.captain_id then ' (captain)' else '' end, ', ' order by p.display_name)
        from public.team_members m join public.profiles p using (user_id) left join public.teams t on t.id = m.team_id
        where m.team_id = '${id}'`);
      expect.soft(stored, `${first}, and then ${second}`).toBe(after);
    }),
  );
});
