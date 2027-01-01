// How the pages with a lineup look in each of their states, on a phone, with a full team of
// people with long names. See "What people see" in docs/design/lineups.md.
import { expect, type Page } from "@playwright/test";
import { newAccount } from "./accounts";
import { answerForOthers, dayIn, FILL, gamePath, newGame, NOT_COMING, saveAnswer, startIn, tabPath, type Answer } from "./games";
import { HAS_LEFT, lockGame, NEITHER, POINTS_NOTE, REASONS, storedLineup, TOO_FEW, WAITING, withLockingSite } from "./lineups";
import { expectFitsLargeText, expectScreenPasses, main, runAsOwner, test } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, joinTeam, newTeam, openAs, removePlayer } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "One column at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

// As long as they can be, with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";
const longest: Answer = { isComing: true, first: "Opposite", second: "Libero", sub: true };
// For the 14 people of a full team. The captain is the first one, and Marlowe the second.
const places = [
  "setter", "outside sub", "outside", "outside", "middle", "middle", "opposite", "libero",
  "outside sub", "outside sub", "middle sub", "middle sub", "opposite sub", "libero sub",
];

for (const colorScheme of ["light", "dark"] as const) {
  const check = async (page: Page, screen: string) => {
    // Buttons that just appeared wait for half a second.
    await page.clock.runFor(1000);
    await expectScreenPasses(page, colorScheme, screen);
    if (colorScheme === "light") await expectFitsLargeText(page, screen);
  };
  const details = { location: longName.repeat(2), opponent: longName };
  /** A full team with a game that everyone is coming to, and whose answers have closed. */
  const fullTeam = async () => {
    const [captain, player] = await Promise.all([longName, "Marlowe"].map(newAccount));
    const team = await newTeam(captain, longName);
    await joinTeam(player, team.code);
    await addTeammates(team, 12, longName);
    const game = await newGame(captain, team, { ...details, day: dayIn(3) });
    await answerForOthers(game, longest);
    // Each gets a place by when they joined. That is the same moment for the made-up players.
    const names = (
      await runAsOwner(`
        select p.display_name from public.team_members m join public.profiles p using (user_id)
        where m.team_id = '${team.id}' order by m.joined_at, m.user_id`)
    ).split("\n");
    const plan = Object.fromEntries(names.map((name, index) => [name.trim(), places[index]]));
    return { captain, player, team, game: await startIn(60, game), plan };
  };

  test(`LOCK-4 LOCK-8 LOCK-11 QUAL-1 QUAL-2 a full lineup with an open place fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    await page.clock.install();
    const { captain, player, team, game, plan } = await fullTeam();
    await lockGame(game, plan);
    await removePlayer(captain, team, `${longName.slice(0, 37)} 12`);
    expect(await storedLineup(game)).toBe("true 13 1");

    await openAs(page, player, gamePath(team, game.id));
    await expect(main(page)).toContainText("You're a sub at Outside");
    await expect(main(page)).toContainText(REASONS.offered);
    await expect(main(page).getByText("Open", { exact: true })).toBeVisible();
    await check(page, "The lineup with subs and an open place, for a player");
    await openAs(page, captain, gamePath(team, game.id));
    await expect(main(page)).toContainText(HAS_LEFT);
    await expect(main(page)).toContainText(NEITHER);
    await check(page, "The lineup with everyone's choices and an open place, for the captain");
  });

  test(`LOCK-9 PREF-5 ACC-3 QUAL-1 QUAL-2 the schedule, dashboard and roster with a lineup fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    await page.clock.install();
    const { captain, player, team, game, plan } = await fullTeam();
    await lockGame(game, plan);
    await openAs(page, player, tabPath(team, "Schedule"));
    await expect(main(page)).toContainText("You're a sub at Outside");
    await check(page, "The schedule with a place");
    await page.goto("/account");
    await expect(main(page)).toContainText("You're a sub at Outside");
    await check(page, "The dashboard with a place");

    await startIn(-60, game);
    await openAs(page, captain, tabPath(team, "Roster"));
    await expect(main(page)).toContainText(POINTS_NOTE, { useInnerText: true });
    await expect(main(page)).toContainText("3 miss points, sub 1 time");
    await check(page, "The roster with everyone's numbers");
  });

  test(`LOCK-2 LOCK-4 QUAL-1 QUAL-2 waiting for a lineup, and a game without one, fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }, testInfo) => {
    const page = await newPerson({ colorScheme });
    await page.clock.install();
    const { captain, team, game } = await fullTeam();
    const other = await newGame(captain, team, { ...details, day: dayIn(4) });
    await runAsOwner(`
      insert into public.game_answers (game_id, team_id, user_id, is_coming, first_choice, second_choice, willing_to_sub)
      select '${other.id}', '${team.id}', user_id, true, 'opposite', 'fill', false
      from public.team_members where team_id = '${team.id}' order by joined_at desc, user_id limit 4`);
    await saveAnswer(captain, other, NOT_COMING);
    // The first one of the day, so that it doesn't have to wait for the full one.
    await startIn(30, other);
    await lockGame(other);

    await openAs(page, captain, gamePath(team, other.id));
    await expect(main(page)).toContainText(TOO_FEW.four, { useInnerText: true });
    await expect(main(page)).toContainText(`Opposite, then ${FILL}`);
    await check(page, "A game with too few players, for the captain");
    await withLockingSite(testInfo.parallelIndex, [game], async (site) => {
      await page.goto(site + gamePath(team, game.id));
      await expect(main(page)).toContainText(WAITING, { useInnerText: true });
      const refresh = main(page).getByRole("link", { name: "Refresh", exact: true });
      await refresh.focus();
      await expect(refresh, "it works with the keyboard").toBeFocused();
      await check(page, "Waiting for the lineup");
    });
  });
}
