// Creating a team, its page, and who can see and change it. What the database refuses
// is in supabase/tests/accounts_teams.test.sql.
import { expect, type BrowserContext } from "@playwright/test";
import {
  expectSignedIn,
  newAccount,
  openAccount,
  pressGoogle,
  putSession,
  returnFromGoogle,
  saveName,
  SOON,
  type Account,
} from "./accounts";
import { loseNextAnswer, press, withBreakableDatabase } from "./breaking";
import {
  button,
  expectFieldError,
  expectFocusKept,
  field,
  heading,
  main,
  pageSource,
  runAsOwner,
  test,
  told,
} from "./pickup";
import { accountsSettings, accountsSite } from "./sites";
import {
  addTeammates,
  askAbout,
  askToDelete,
  askToLeave,
  askToReset,
  createTeamButton,
  expectMaybeCreated,
  expectManagesAsPlayer,
  expectMaybeReset,
  expectOthers,
  expectPlayers,
  expectRoster,
  INVITED,
  inviteCookies,
  invitePath,
  joinQuestion,
  joinTeam,
  linkToTeam,
  managePath,
  manageTeam,
  newTeam,
  openAs,
  runAs,
  sendTeam,
  storedTeams,
  teamForm,
  teamPath,
  UNAVAILABLE,
  watchCopying,
  wordField,
  WRONG_LINK,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
// GitHub's computers are set to UTC, which no team can have.
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

test("ACC-3 TEAM-1 TEAM-3 TEAM-4 TEAM-7 a captain creates a team, and a friend signs up and joins with the copied link", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const [captain, friend] = await Promise.all([newPerson(), newPerson()]);
  const [juniper, marlowe] = await Promise.all([newAccount("Juniper"), newAccount()]);
  const copied = await watchCopying(captain);
  await putSession(captain.context(), juniper.session);
  await openAccount(captain);
  await expect(main(captain)).toContainText(
    "You're not on a team yet. Create one, or open the invite link from your captain.",
  );
  await createTeamButton(captain).click();
  await expect(captain).toHaveURL("/account/teams/new");
  await expect(main(captain)).toContainText("All game times will use this.");
  await expect(field(captain, "Time zone")).toHaveValue("America/Denver");
  await field(captain, "Team name").fill("Falcons");
  await button(captain, "Create team").dblclick();
  await expect(heading(captain, "Falcons")).toBeVisible();
  await expect(main(captain)).toContainText("This team is incomplete. It needs 4 more players.");
  await expectPlayers(captain, [["Juniper", "Captain", "You"]]);
  await expect(captain).toHaveURL(/\/account\/teams\/[\da-f-]{36}$/);
  const address = captain.url();
  // It just appeared, so it doesn't work right away.
  await expect(async () => {
    if (captain.url() === address) await manageTeam(captain).click({ timeout: 1000 });
    await expect(captain).toHaveURL(`${address}/manage`, { timeout: 1000 });
  }).toPass();
  await button(captain, "Copy invite link").click();
  await expect.poll(copied).toMatch(/^http:\/\/localhost:\d+\/account\/join\/[\w-]{20,}$/);
  const link = (await copied())!;

  await friend.goto(link);
  await expect(heading(friend, INVITED)).toBeVisible();
  await expect(main(friend)).toContainText(
    "If Google won't let you sign in here, open this link in Safari or Chrome.",
  );
  // Only people who are signed in see whose team it is.
  expect(await pageSource(friend.context(), link)).not.toMatch(/Falcons|Juniper/);
  const google = await pressGoogle(friend);
  const back = await friend.context().newPage();
  await back.goto(await returnFromGoogle(google, marlowe));
  await expect.soft(main(back)).toContainText(
    /After this, you can join the team you were invited to\..*Display name/,
  );
  await saveName(back, "Marlowe");
  await expect(joinQuestion(back, "Falcons")).toBeVisible();
  await expect(main(back)).toContainText("Captain: Juniper");
  await expect(main(back)).toContainText("Your teammates will see your name, Marlowe.");
  await button(back, "Join team").click();
  await expect(heading(back, "Falcons")).toBeVisible();
  await expect(back).toHaveURL(address);
  await expectPlayers(back, [["Juniper", "Captain"], ["Marlowe", "You"]]);
  expect(await inviteCookies(back.context())).toEqual([]);

  await expectRoster(captain, "Falcons", [["Juniper", "Captain", "You"], ["Marlowe"]]);
  await captain.getByRole("link", { name: "Refresh", exact: true }).click();
  await expect(main(captain)).toContainText("It needs 3 more players.");
  await expectPlayers(captain, [["Juniper", "Captain", "You"], ["Marlowe"]]);
  await openAccount(captain);
  await expect(heading(captain, "Your teams")).toBeVisible();
  await expect.soft(main(captain)).toContainText(/Your teams.*Falcons.*Create a team.*Your account/);
  // The double tap made one team.
  const team = main(captain).getByRole("listitem").filter({ hasText: "Falcons" });
  await expect(team).toHaveText(/2 players/);
  await expect(team).toContainText("Captain");
  await team.getByRole("link").click();
  await expect(heading(captain, "Falcons")).toBeVisible();
});

test("ACC-5 TEAM-4 TEAM-5 TEAM-7 QUAL-3 only the team sees it, and only the captain gets the invite code", async ({
  page,
  context,
  newPerson,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);

  for (const account of [aster, null]) {
    await test.step(account ? "someone else" : "someone who isn't signed in", async () => {
      await context.clearCookies();
      if (account) await putSession(context, account.session);
      for (const pathTo of [teamPath, managePath]) {
        const seen = [];
        for (const id of [team.id, crypto.randomUUID(), "not-an-id"]) {
          const response = await page.goto(pathTo(id));
          await expect(main(page)).toContainText(UNAVAILABLE);
          seen.push([response!.status(), await page.title(), await main(page).innerText()]);
          const source = await pageSource(context, pathTo(id));
          expect(source.includes(team.code), "the invite code").toBe(false);
          expect(source).not.toMatch(/Falcons|Juniper|Marlowe|America\/Denver/);
        }
        expect(seen[0], "a real team and a made-up ID look the same").toEqual(seen[1]);
        expect(seen[2]).toEqual(seen[1]);
      }
      await page.goto("/account/teams/new");
      if (!account) await expect(button(page, "Create team")).toHaveCount(0);
    });
  }

  // An account ID could be used to follow someone from team to team.
  const secrets = [juniper, marlowe].flatMap(({ id, email }) => [id, email]);
  const [captainsPlace, playersPlace] = (
    await runAsOwner(`
      select m.player_id from public.team_members m join public.teams t on t.id = m.team_id
      where t.id = '${team.id}' order by m.user_id = t.captain_id desc`)
  ).split("\n");
  const player = await newPerson();
  await openAs(player, marlowe, teamPath(team.id));
  await expectPlayers(player, [["Juniper", "Captain"], ["Marlowe", "You"]]);
  await player.goto(managePath(team.id));
  await expectManagesAsPlayer(player);
  /** Both of the team's pages. */
  const sources = async (one: BrowserContext) =>
    (await pageSource(one, teamPath(team.id))) + (await pageSource(one, managePath(team.id)));
  const asPlayer = await sources(player.context());
  expect(asPlayer).toContain("Falcons");
  await putSession(context, juniper.session);
  const asCaptain = await sources(context);
  expect(asCaptain).toContain(team.code);
  expect(asCaptain, "what the captain's buttons send").toContain(playersPlace);
  await putSession(context, aster.session);
  const invited = await pageSource(context, invitePath(team.code));
  expect(invited).toContain("Juniper");
  for (const [what, source, hidden] of [
    ["a player", asPlayer, [team.code, captainsPlace, playersPlace, ...secrets.slice(0, 2)]],
    ["the captain", asCaptain, [captainsPlace, ...secrets.slice(2)]],
    ["someone with the link", invited, [team.id, "Marlowe", captainsPlace, playersPlace, ...secrets]],
  ] as const) {
    for (const secret of [...hidden, accountsSettings.SUPABASE_PUBLISHABLE_KEY]) {
      expect(source.includes(secret), `${what} gets ${secret}`).toBe(false);
    }
  }
});

test("ACC-2 TEAM-1 TEAM-6 the form for a team offers only real time zones, and keeps what was typed", async ({
  newPerson,
}) => {
  const page = await newPerson({ timezoneId: "Asia/Kolkata" });
  const [juniper, starting] = await Promise.all([newAccount("Juniper"), newAccount()]);
  await openAs(page, starting, "/account/teams/new");
  await expect(button(page, "Create team")).toHaveCount(0);

  await openAs(page, juniper, "/account/teams/new");
  const zone = field(page, "Time zone");
  // Browsers still use the old name.
  await expect(zone).toHaveValue(/^Asia\/(Kolkata|Calcutta)$/);
  const zones = await zone.evaluate((select: HTMLSelectElement) =>
    [...select.options].map(({ value }) => value).filter((value) => value !== ""),
  );
  expect(new Set(zones).size, "no zone is there twice").toBe(zones.length);
  const others = ["Africa/Abidjan", "America/Toronto", "Asia/Tokyo", "Europe/London"];
  expect(zones).toEqual(expect.arrayContaining(others));
  const firstOther = Math.min(...others.map((one) => zones.indexOf(one)));
  const places = ["New_York", "Chicago", "Denver", "Phoenix", "Los_Angeles", "Anchorage"];
  for (const us of [...places.map((place) => `America/${place}`), "Pacific/Honolulu"]) {
    expect(zones.slice(0, firstOther), "the US zones are first").toContain(us);
  }

  await sendTeam(page).click();
  await expectFieldError(field(page, "Team name"));
  await zone.selectOption("America/Phoenix");
  await field(page, "Team name").fill("q".repeat(41));
  await sendTeam(page).click();
  await expectFieldError(field(page, "Team name"));
  await expect(field(page, "Team name")).toHaveValue("q".repeat(41));

  await field(page, "Team name").fill("Herons");
  await loseNextAnswer(page);
  await sendTeam(page).click();
  await expectMaybeCreated(page, "Herons");
  await expect(zone).toHaveValue("America/Phoenix");
  expect(await storedTeams(juniper)).toContain("Herons");

  await runAs(juniper, "select public.create_team('Team ' || n, 'America/Denver') from generate_series(2, 10) n");
  // Fails with the first zone that the database refuses.
  await runAs(
    juniper,
    `do $$
      declare
        team text := (select public.get_my_teams() -> 0 ->> 'id');
        zone text;
      begin
        foreach zone in array array[${zones.map((one) => `'${one}'`).join()}] loop
          begin
            perform public.save_team(team::uuid, 'Team', zone);
          exception when others then
            raise exception 'the database refuses %: %', zone, sqlerrm;
          end;
        end loop;
      end $$`,
  );
  await field(page, "Team name").fill("Falcons");
  await sendTeam(page).click();
  await expect(told(page, /10 teams/)).toBeVisible();
  await expect(field(page, "Team name")).toHaveValue("Falcons");
  await expect(zone).toHaveValue("America/Phoenix");
  expect(await storedTeams(juniper)).not.toContain("Falcons");
});

test("TEAM-4 TEAM-6 QUAL-2 the captain changes the team and resets the link, with the keyboard alone", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await openAs(page, juniper, teamPath(team.id));
  await expect(main(page)).toContainText(/Denver/);
  await manageTeam(page).press("Enter");
  await expect(page).toHaveURL(managePath(team.id));
  await expect(button(page, "Copy invite link")).toBeEnabled();

  await press(page, "Change team");
  await expect(field(page, "Team name")).toHaveValue("Falcons");
  await expect(field(page, "Time zone")).toHaveValue("America/Denver");
  await field(page, "Team name").fill("...");
  await sendTeam(page).press("Enter");
  await expectFieldError(field(page, "Team name"));
  await expect(field(page, "Team name")).toHaveValue("...");
  await field(page, "Team name").fill("<i>Night Owls</i>");
  await field(page, "Time zone").selectOption("America/New_York");
  await sendTeam(page).press("Enter");
  await expect(linkToTeam(page, "<i>Night Owls</i>")).toBeVisible();
  await expect(teamForm(page)).toHaveCount(0);
  await expectFocusKept(page);

  const link = field(page, "Invite link");
  const oldLink = await link.inputValue();
  expect(oldLink).toContain(team.code);
  await askToReset(page);
  await press(page, "Keep it");
  await expect(button(page, "Yes, reset it")).toHaveCount(0);
  await expect(link).toHaveValue(oldLink);
  await expectFocusKept(page);
  await askToReset(page);
  await expect(button(page, "Yes, reset it")).toBeEnabled();
  await press(page, "Yes, reset it");
  await expect(link).not.toHaveValue(oldLink);
  await expect(button(page, "Yes, reset it")).toHaveCount(0);
  await expectFocusKept(page);
  await expectOthers(page, ["Marlowe"]);

  const other = await newPerson();
  await openAs(other, aster, oldLink);
  await expect(main(other)).toContainText(WRONG_LINK);
  await expect(main(other)).not.toContainText("Night Owls");
  const newLink = await link.inputValue();
  await other.goto(newLink);
  await expect(joinQuestion(other, "<i>Night Owls</i>")).toBeVisible();

  await askToReset(page);
  await loseNextAnswer(page);
  await button(page, "Yes, reset it").click();
  const reload = await expectMaybeReset(page, juniper);
  expect(await reload()).not.toBe(newLink);
  await expectRoster(page, "<i>Night Owls</i>", [["Juniper", "Captain", "You"], ["Marlowe"]]);
  await expect(main(page)).toContainText(/New.York/);
});

test("TEAM-1 TEAM-2 TEAM-4 TEAM-5 TEAM-6 TEAM-9 QUAL-3 a form or button does nothing for someone who signed in after it was opened", async ({
  context,
}) => {
  const [juniper, bramble, dahlia] = await Promise.all(["Juniper", "Bramble", "Dahlia"].map(newAccount));
  const [team, others, shared] = await Promise.all([
    newTeam(juniper),
    newTeam(dahlia, "Night Owls"),
    newTeam(dahlia, "Herons"),
  ]);
  await Promise.all([
    joinTeam(bramble, team.code),
    // Bramble could leave this one too.
    ...[juniper, bramble].map((one) => joinTeam(one, shared.code)),
  ]);
  await putSession(context, juniper.session);
  const ofTeam = managePath(team.id);
  const [creating, joining, changing, resetting, handingOver, removing, deleting, leaving] =
    await Promise.all(
      [
        "/account/teams/new",
        invitePath(others.code),
        ...Array.from({ length: 5 }, () => ofTeam),
        managePath(shared.id),
      ].map(async (path) => {
        const page = await context.newPage();
        await page.goto(path);
        return page;
      }),
    );
  await field(creating, "Team name").fill("Herons");
  await field(creating, "Time zone").selectOption("America/Phoenix");
  await button(changing, "Change team").click();
  await field(changing, "Team name").fill("Herons");
  await expect(joinQuestion(joining, "Night Owls")).toBeVisible();
  await askToReset(resetting);
  const buttons = [
    sendTeam(creating),
    sendTeam(changing),
    button(joining, "Join team"),
    button(resetting, "Yes, reset it"),
    ...(await Promise.all([
      askAbout(handingOver, "Bramble", "Make captain"),
      askAbout(removing, "Bramble", "Remove from team"),
      askToDelete(deleting, "Falcons", "delete"),
      askToLeave(leaving, "Herons"),
    ])),
  ];
  const before = await storedTeams(juniper, bramble, dahlia);

  for (const { someoneElse, message } of [
    { someoneElse: null, message: "You're not signed in anymore." },
    { someoneElse: bramble, message: "Someone else has signed in since you opened this page" },
  ]) {
    await context.clearCookies({ name: /^sb-/ });
    if (someoneElse) await putSession(context, someoneElse.session);
    await Promise.all(
      buttons.map(async (one) => {
        await one.click();
        await expect(told(one.page(), message)).toBeVisible();
      }),
    );
    for (const page of [creating, changing]) {
      await expect(field(page, "Team name")).toHaveValue("Herons");
    }
    await expect(field(creating, "Time zone")).toHaveValue("America/Phoenix");
    await expect(wordField(deleting)).toHaveValue("delete");
    expect(await storedTeams(juniper, bramble, dahlia)).toBe(before);
  }
});

test("TEAM-4 TEAM-5 TEAM-7 when Supabase doesn't answer, a team's page and its buttons soon say so", async ({
  page,
  newPerson,
}, testInfo) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await addTeammates(team, 1);
  const joining = await newPerson();
  const log = await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink) => {
      await openAs(joining, marlowe, site + invitePath(team.code));
      await expect(joinQuestion(joining, "Falcons")).toBeVisible();
      await putSession(page.context(), juniper.session);
      const [creating, resetting, removing] = await Promise.all(
        ["/account/teams/new", managePath(team.id), managePath(team.id)].map(async (path) => {
          const one = await page.context().newPage();
          await one.goto(site + path);
          return one;
        }),
      );
      const managing = await page.context().newPage();
      await field(creating, "Team name").fill("Herons");
      await askToReset(resetting);
      await expect(button(resetting, "Yes, reset it")).toBeEnabled();
      const remove = await askAbout(removing, "Player 1", "Remove from team");
      await expect(remove).toBeEnabled();
      await expect(button(joining, "Join team")).toBeEnabled();

      setLink("never answers");
      const [reload] = await Promise.all([
        button(resetting, "Yes, reset it")
          .click()
          .then(() => expectMaybeReset(resetting, juniper, SOON)),
        // This resets the link too.
        remove.click().then(() => expectMaybeReset(removing, juniper, SOON)),
        sendTeam(creating)
          .click()
          .then(() => expectMaybeCreated(creating, "Herons", SOON)),
        ...[page, managing].map(async (one) => {
          await one.goto(site + (one === page ? teamPath : managePath)(team.id), SOON);
          await expect(main(one)).toContainText("We can't reach our database");
          await expect(main(one)).not.toContainText(UNAVAILABLE);
        }),
        button(joining, "Join team")
          .click()
          .then(() => expect.soft(button(joining, "Joining…")).toBeVisible())
          .then(() => expect(told(joining, "We can't reach our database")).toBeVisible(SOON)),
      ]);

      setLink("up");
      await reload();
      await button(joining, "Join team").click();
      await expectPlayers(joining, [["Juniper", "Captain"], ["Player 1"], ["Marlowe", "You"]]);
      await page.reload();
      await expect(heading(page, "Falcons")).toBeVisible();
      await openAccount(page, site);
      await expectSignedIn(page, "Juniper");
    },
    accountsSettings,
  );
  expect(log.includes(team.code), "the log has the invite code").toBe(false);
  expect(log).not.toMatch(/Falcons|Juniper|Marlowe/);
});

test("TEAM-1 TEAM-3 two people can't both take the 14th place, and one person can't create an 11th team at the same moment", async () => {
  const [juniper, marlowe, aster] = await Promise.all(["Juniper", "Marlowe", "Aster"].map(newAccount));
  const team = await newTeam(juniper);
  await addTeammates(team, 12);
  await runAs(juniper, "select public.create_team('Team ' || n, 'America/Denver') from generate_series(2, 9) n");

  // Each waits before it ends, so that neither can see what the other has done.
  const outcome = async (account: Account, call: string) => {
    try {
      await runAs(account, `select public.${call}; select pg_sleep(1)`);
      return "done";
    } catch (error) {
      return /ERROR: +(\w+)/.exec(String(error))?.[1];
    }
  };
  const join = `join_team('${team.code}')`;
  const create = "create_team('Herons', 'America/Denver')";
  const [first, second, third, fourth] = await Promise.all([
    outcome(marlowe, join),
    outcome(aster, join),
    outcome(juniper, create),
    outcome(juniper, create),
  ]);
  expect([first, second].sort()).toEqual(["done", "team_full"]);
  expect([third, fourth].sort()).toEqual(["done", "too_many_teams"]);
  const counts = await runAsOwner(`
    select (select count(*) from public.team_members where team_id = '${team.id}'),
      (select count(*) from public.teams where captain_id = '${juniper.id}')`);
  expect(counts).toBe("14|10");
});
