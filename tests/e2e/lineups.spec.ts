// A game locks, and everyone sees who plays where. See "What people see" in
// docs/design/lineups.md. Every reason is in tests/unit/accounts/lineups.test.ts, what the
// database gives to whom in supabase/tests/lineups.test.sql, and the numbers for a whole season
// in supabase/tests/lineups_points.test.sql.
import { expect, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import {
  answerForm,
  cancelGame,
  COMING,
  dayIn,
  expectClosed,
  expectLists,
  expectOwnAnswer,
  fillGame,
  FILL,
  gameForm,
  gameItems,
  gamePath,
  movingQuestion,
  NOT_COMING,
  openForm,
  sendGame,
  startIn,
  tabPath,
  YES_MOVE,
  type Answer,
  type Game,
  type Position,
} from "./games";
import {
  andLineup,
  answersBy,
  askToLock,
  closedGame,
  expectLineup,
  expectPlace,
  FIRST,
  HAS_LEFT,
  lockGame,
  MOVED_UP,
  NEITHER,
  NEVER,
  newKey,
  nextGame,
  NOT_PLAYING,
  POINTS_NOTE,
  REASONS,
  SECOND,
  storedLineup,
  TOO_FEW,
  WAITING,
  withLockingSite,
} from "./lineups";
import { button, main, pageSource, test } from "./pickup";
import { accountsSite } from "./sites";
import { callAs, joinTeam, openAs, removePlayer } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const wants = (first: Position, second: Position, sub = false): Answer => ({ isComing: true, first, second, sub });
const list = (page: Page, name: string) => main(page).getByRole("listitem").filter({ hasText: name });

test("LOCK-1 LOCK-2 LOCK-4 LOCK-5 LOCK-8 PREF-5 a closed game gets its lineup without the captain, and each player sees their own place", { tag: "@quick" }, async ({
  page,
  newPerson,
}, testInfo) => {
  // Only one lineup is best for these choices: Marlowe is the one who can play Libero.
  const { juniper, marlowe, team, game } = await closedGame({
    Juniper: wants("Setter", "Middle"),
    Marlowe: wants("Setter", "Libero"),
    Aster: wants("Outside", "Setter"),
    Bramble: wants("Outside", "Setter"),
    Clover: wants("Middle", "Outside"),
    Dahlia: wants("Middle", "Outside"),
    Elder: wants("Opposite", "Outside"),
    Fern: NOT_COMING,
    Heather: null,
  });
  const captain = await newPerson();
  await withLockingSite(testInfo.parallelIndex, [game], async (site) => {
    await openAs(page, marlowe, site + gamePath(team, game.id));
    await expect(main(page)).toContainText(WAITING, { useInnerText: true });
    await expect(main(page)).toContainText("You're coming");
    expect(await askToLock(site, JSON.stringify({ key: await newKey() }))).toBe(204);
    await main(page).getByRole("link", { name: "Refresh", exact: true }).click();
    await expectPlace(page, "You're playing Libero", REASONS.second);
    await expectLineup(page, "Setter Juniper Outside Aster Bramble Middle Clover Dahlia Opposite Elder Libero Marlowe");
    await expectLists(page, [["Not coming", ["Fern", "Heather"]]]);
    await expect(main(page)).not.toContainText(WAITING);

    await openAs(captain, juniper, site + gamePath(team, game.id));
    await expectPlace(captain, "You're playing Setter", REASONS.first);
    await expectLineup(
      captain,
      `Setter Juniper Setter, then Middle ${FIRST}`,
      `Outside Aster Outside, then Setter ${FIRST} Bramble Outside, then Setter ${FIRST}`,
      `Middle Clover Middle, then Outside ${FIRST} Dahlia Middle, then Outside ${FIRST}`,
      `Opposite Elder Opposite, then Outside ${FIRST}`,
      `Libero Marlowe Setter, then Libero ${SECOND}`,
    );
  });
});

test("LOCK-4 LOCK-8 LOCK-9 PREF-5 ACC-3 with subs, a player sees only their own reason, and the captain what everyone got", async ({
  page,
  newPerson,
}) => {
  const { juniper, marlowe, team, game } = await closedGame({
    Juniper: COMING,
    Marlowe: wants("Setter", "Libero"),
    Aster: wants("Setter", "Outside", true),
    Bramble: wants("Outside", "Opposite", true),
    Clover: wants("Middle", FILL),
    Dahlia: wants("Middle", "Setter"),
    Elder: wants("Setter", FILL),
    Heather: wants("Outside", "Setter"),
    Iris: wants("Libero", "Middle"),
  });
  await lockGame(game, {
    Juniper: "opposite", Marlowe: "outside sub", Aster: "setter", Bramble: "opposite sub", Clover: "middle",
    Dahlia: "middle", Elder: "outside", Heather: "outside", Iris: "libero",
  });

  const path = gamePath(team, game.id);
  await openAs(page, marlowe, path);
  await expectPlace(page, "You're a sub at Outside", `${REASONS.neither} ${REASONS.shared}`);
  await expectLineup(
    page,
    "Setter Aster Outside Elder Heather Middle Clover Dahlia Opposite Juniper Libero Iris",
    "Subs Outside Marlowe Opposite Bramble",
  );
  await expect(main(page)).not.toContainText("Got ");
  const source = await pageSource(page.context(), path);
  expect(source, "it has the lineup").toContain("Bramble");
  for (const [secret, why] of [
    [/first_choice|second_choice|fill_alone/, "what someone else got"],
    [/Middle, then|Outside, then|Libero, then/, "someone else's choices"],
    [/missPoints|subAppearances|miss_points|sub_appearances/, "the numbers for the matching"],
    [new RegExp(juniper.id), "an account ID"],
    [/@example\.com/, "an email address"],
  ] as const) {
    expect(source, why).not.toMatch(secret);
  }
  await page.goto(tabPath(team, "Schedule"));
  await expect(gameItems(page)).toContainText("You're a sub at Outside");
  await expect(gameItems(page)).toContainText("9 coming");
  await expect(gameItems(page)).not.toContainText("You're coming");
  await page.goto("/account");
  await expect(list(page, team.name)).toContainText("You're a sub at Outside");

  const captain = await newPerson();
  await openAs(captain, juniper, path);
  await expectPlace(captain, "You're playing Opposite", "You chose Fill, so you can play anywhere.");
  await expectLineup(
    captain,
    `Setter Aster Setter, then Outside Willing to be a sub ${FIRST}`,
    `Outside Elder Setter, then ${FILL} ${SECOND} Heather Outside, then Setter ${FIRST}`,
    `Middle Clover Middle, then ${FILL} ${FIRST} Dahlia Middle, then Setter ${FIRST}`,
    `Opposite Juniper ${FILL} Libero Iris Libero, then Middle ${FIRST}`,
    `Subs Outside Marlowe Setter, then Libero ${NEITHER}`,
    `Opposite Bramble Outside, then Opposite Willing to be a sub ${SECOND}`,
  );
  await captain.goto(tabPath(team, "Schedule"));
  await expect(gameItems(captain)).toContainText("You're playing Opposite");
});

test("LOCK-8 LOCK-11 ACC-4 a place becomes open when someone leaves before the start, and a deleted account is a former player after it", async ({
  page,
  newPerson,
}) => {
  const { juniper, marlowe, team, game } = await closedGame({
    Juniper: COMING,
    Marlowe: wants("Libero", "Setter"),
    Aster: COMING,
    Bramble: COMING,
    Clover: COMING,
  });
  // Someone who can delete their own account.
  const poppy = await newAccount("Poppy");
  await joinTeam(poppy, team.code);
  await answersBy(game, { Poppy: wants("Middle", "Outside") });
  await lockGame(game, {
    Juniper: "outside", Marlowe: "setter", Aster: "outside", Bramble: "middle", Clover: "opposite", Poppy: "middle",
  });

  const path = gamePath(team, game.id);
  const captain = await newPerson();
  await openAs(captain, juniper, path);
  await expect(main(captain)).toContainText(`Libero, then Setter ${MOVED_UP}`, { useInnerText: true });
  await expect(main(captain)).not.toContainText(HAS_LEFT);
  await removePlayer(juniper, team, "Aster");
  await captain.reload();
  await expect(main(captain)).toContainText(HAS_LEFT);
  await expect(main(captain)).not.toContainText("Fill the open place");

  await openAs(page, marlowe, path);
  await expectLineup(page, "Setter Marlowe Outside Juniper Open Middle Bramble Poppy Opposite Clover");
  // There were 6 players, also now that one has left.
  await expectPlace(page, "You're playing Setter", REASONS.movedUp);
  await expect(main(page), "only for the captain").not.toContainText(HAS_LEFT);
  await expect(main(page)).not.toContainText("Aster");

  await startIn(-1, game);
  await callAs(poppy, "delete_my_account");
  await page.reload();
  await expectLineup(page, "Setter Marlowe Outside Juniper Open Middle Bramble Former player Opposite Clover");
  await expect(main(page)).not.toContainText("Poppy");
  await captain.reload();
  await expect(main(captain)).toContainText("Former player");
  await expect(main(captain), "nothing can be done about it anymore").not.toContainText(HAS_LEFT);
  await expect(main(page)).not.toContainText("Not coming");
});

test("LOCK-4 LOCK-1 with 4 players there's no lineup, and until then the page says who decides", async ({
  page,
  newPerson,
}) => {
  const choices = wants("Setter", "Libero");
  const { juniper, marlowe, team, game } = await closedGame({
    Juniper: choices, Marlowe: choices, Aster: COMING, Bramble: COMING, Clover: NOT_COMING,
  });
  const path = gamePath(team, game.id);
  await openAs(page, marlowe, path);
  // The job is switched off here.
  await expectClosed(page);
  await expect(main(page)).not.toContainText("in a few minutes");
  await lockGame(game);
  await page.reload();
  await expect(main(page)).toContainText(TOO_FEW.four, { useInnerText: true });
  await expectLists(page, [
    ["Coming", ["Juniper", "Marlowe You", "Aster", "Bramble"]],
    ["Not coming", ["Clover"]],
  ]);
  await expectLineup(page, "no lineup");
  await expectOwnAnswer(page, choices);
  await expect(main(page)).not.toContainText(/You're (playing|not playing|a sub)|Answers are closed/);
  await page.goto(tabPath(team, "Schedule"));
  await expect(gameItems(page)).toContainText("No lineup");
  await expect(gameItems(page)).toContainText("4 coming");
  await expect(gameItems(page)).not.toContainText("You're coming");
  await page.goto("/account");
  await expect(list(page, team.name)).toContainText("No lineup");

  const captain = await newPerson();
  await openAs(captain, juniper, path);
  await expect(main(captain)).toContainText(TOO_FEW.four, { useInnerText: true });
  await expectLists(captain, [
    ["Coming", ["Juniper You Setter, then Libero", "Marlowe Setter, then Libero", `Aster ${FILL}`, `Bramble ${FILL}`]],
    ["Not coming", ["Clover"]],
  ]);
});

test("LOCK-4 with nobody or 1 player the page says so, and once a game has started it says how it was", async ({ page }) => {
  const { juniper, marlowe, team, game: four } = await closedGame(
    { Juniper: COMING, Marlowe: NOT_COMING, Aster: COMING, Bramble: COMING, Clover: COMING },
    60,
  );
  const one = await nextGame(juniper, team, { Aster: COMING, Marlowe: NOT_COMING }, 70);
  const nobody = await nextGame(juniper, team, { Marlowe: NOT_COMING }, 80);
  // In the order they start, because a later game waits for an earlier one.
  for (const game of [four, one, nobody]) await lockGame(game);

  const expectNone = async (game: Game, text: string) => {
    await page.goto(gamePath(team, game.id));
    await expect(main(page)).toContainText(text, { useInnerText: true });
    await expectOwnAnswer(page, NOT_COMING);
  };
  await putSession(page.context(), marlowe.session);
  await expectNone(one, TOO_FEW.one);
  await expectLists(page, [
    ["Coming", ["Aster"]],
    ["Not coming", ["Juniper", "Marlowe You", "Bramble", "Clover"]],
  ]);
  await expectNone(nobody, TOO_FEW.nobody);
  await expectLists(page, [["Not coming", ["Juniper", "Marlowe You", "Aster", "Bramble", "Clover"]]]);
  for (const game of [four, one, nobody]) await startIn(-60, game);
  await expectNone(four, TOO_FEW.fourBefore);
  await expectNone(one, TOO_FEW.oneBefore);
  await expectNone(nobody, TOO_FEW.nobodyBefore);
});

test("LOCK-4 SCH-4 ACC-3 whoever isn't coming isn't playing, also without an answer, and a cancelled game has no lineup", async ({
  page,
  newPerson,
}) => {
  const five = { Aster: COMING, Bramble: COMING, Clover: COMING, Dahlia: COMING, Elder: COMING };
  const plan = { Aster: "setter", Bramble: "outside", Clover: "outside", Dahlia: "middle", Elder: "middle" };
  const { juniper, marlowe, team, game } = await closedGame({ Marlowe: NOT_COMING, Juniper: null, ...five });
  await lockGame(game, plan);
  const captain = await newPerson();
  await Promise.all([putSession(page.context(), marlowe.session), putSession(captain.context(), juniper.session)]);
  for (const [one, reason] of [[page, REASONS.cantCome], [captain, REASONS.noAnswer]] as const) {
    await one.goto(gamePath(team, game.id));
    await expectPlace(one, NOT_PLAYING, reason);
    await one.goto(tabPath(team, "Schedule"));
    await expect(gameItems(one)).toContainText(NOT_PLAYING);
    await one.goto("/account");
    await expect(list(one, team.name)).toContainText(NOT_PLAYING);
  }
  await page.goto(gamePath(team, game.id));
  await expectLineup(page, "Setter Aster Outside Bramble Clover Middle Dahlia Elder");
  await expectLists(page, [["Not coming", ["Juniper", "Marlowe You"]]]);

  await cancelGame(juniper, game);
  await page.reload();
  await expect(main(page)).toContainText("Cancelled");
  await expectLineup(page, "no lineup");
  await expect(main(page)).not.toContainText(NOT_PLAYING);
  await page.goto(tabPath(team, "Schedule"));
  await expect(gameItems(page)).toContainText("Cancelled");
  await expect(gameItems(page)).not.toContainText(/You're|\d coming/);

  // A past game keeps its lineup.
  const past = await nextGame(juniper, team, five);
  await lockGame(past, plan);
  await startIn(-60, past);
  await page.goto(gamePath(team, past.id));
  await expectLineup(page, "Setter Aster Outside Bramble Clover Middle Dahlia Elder");
  await expectPlace(page, NOT_PLAYING, REASONS.noAnswer);
  await expect(main(page)).not.toContainText("Not coming");
});

test("LOCK-9 PREF-5 the roster shows a player their own miss points and sub count once a game starts, and the captain everyone's", async ({
  page,
  newPerson,
}) => {
  const others = { Bramble: COMING, Clover: COMING, Dahlia: COMING, Elder: COMING, Fern: COMING, Heather: COMING };
  const starters = { Bramble: "outside", Clover: "outside", Dahlia: "middle", Elder: "middle", Fern: "opposite", Heather: "libero" };
  const first = { Juniper: COMING, Marlowe: wants("Setter", "Libero"), Aster: wants("Setter", "Middle"), ...others };
  const { juniper, marlowe, team, game } = await closedGame(first, 60);
  const captain = await newPerson();
  await Promise.all([putSession(page.context(), marlowe.session), putSession(captain.context(), juniper.session)]);
  const path = tabPath(team, "Roster");
  // Here the job is always switched off. Then the roster is as it was before there were lineups.
  for (const person of [page, captain]) {
    await person.goto(path);
    await expect(main(person)).toContainText("Players (9)");
    await expect(main(person), "without any lineup").not.toContainText(/miss point|never a sub/i);
  }

  await lockGame(game, { Juniper: "setter", Marlowe: "outside sub", Aster: "middle sub", ...starters });
  const second = await nextGame(juniper, team, { Juniper: COMING, Marlowe: COMING, ...others }, 90);
  await lockGame(second, { Juniper: "setter", Marlowe: "outside sub", ...starters });
  await page.goto(path);
  await expect(list(page, "Marlowe"), "neither game has started").toContainText(NEVER);
  await expect(main(page)).toContainText(POINTS_NOTE, { useInnerText: true });

  await startIn(-120, game);
  await startIn(-60, second);
  await page.reload();
  await expect(list(page, "Marlowe")).toContainText("3 miss points, sub 2 times");
  await expect(main(page).getByText(/\d miss points?,/)).toHaveCount(1);
  const source = (await pageSource(page.context(), path)).replace(/<!-- -->/g, "");
  expect(source, "someone else's numbers").not.toContain("1 miss point,");
  expect(source, "someone else's numbers").not.toContain(NEVER);

  await captain.goto(path);
  await expect(list(captain, "Marlowe")).toContainText("3 miss points, sub 2 times");
  await expect(list(captain, "Aster")).toContainText("1 miss point, sub 1 time");
  await expect(list(captain, "Juniper")).toContainText(NEVER);
  await expect(main(captain).getByText(/\d miss points?,/)).toHaveCount(9);
});

test("SCH-3 moving a locked game to another day asks about the lineup too, and other changes keep it", async ({ page }) => {
  const names = ["Juniper", "Marlowe", "Aster", "Bramble", "Clover"];
  const { juniper, team, game } = await closedGame({
    ...Object.fromEntries(names.map((name) => [name, COMING])),
    Dahlia: NOT_COMING,
  });
  await lockGame(game, { Juniper: "setter", Marlowe: "outside", Aster: "outside", Bramble: "middle", Clover: "middle" });
  await openAs(page, juniper, gamePath(team, game.id));
  await openForm(page);
  await fillGame(page, { location: "New gym" });
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expect(main(page)).toContainText("New gym");
  await expect(main(page)).toContainText("You're playing Setter");
  expect(await storedLineup(game)).toBe("true 5 0");

  await openForm(page);
  await fillGame(page, { day: dayIn(9), time: "19:00" });
  await sendGame(page).click();
  await expect(main(page)).toContainText(movingQuestion(andLineup("all 6 answers")), { useInnerText: true });
  expect(await storedLineup(game), "nothing happened yet").toBe("true 5 0");
  await button(page, "Go back").click();
  await sendGame(page).click();
  await button(page, YES_MOVE).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expect(answerForm(page), "everyone has to answer again").toBeVisible();
  await expectLineup(page, "no lineup");
  expect(await storedLineup(game)).toBe("");
});
