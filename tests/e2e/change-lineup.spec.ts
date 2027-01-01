// The captain changes a lineup, and what the team sees then. See "Changing the lineup, in part 2"
// in docs/design/lineups.md. The form itself is in change-lineup-form.spec.ts, and what the
// database takes in supabase/tests/change_lineup.test.sql.
import { expect, type Page } from "@playwright/test";
import {
  AGAIN,
  addButton,
  CHANGE,
  choose,
  chooseFor,
  expectForm,
  expectNeeded,
  expectNoForm,
  NUMBERS_CHANGED,
  openChange,
  openFormAs,
  OUT,
  placeField,
  PUBLISH_NONE,
  publish,
  publishedGame,
  publishPlan,
  REPLACES,
  SEVEN,
  SEVEN_FORM,
  SEVEN_PLAN,
  STAYS,
  STAYS_WITH_NEW,
  wants,
  WORK_OUT,
  workOut,
  YES_REPLACE,
} from "./change-lineup";
import { cancelGame, COMING, expectLists, gamePath, newGame, NOT_COMING, startIn } from "./games";
import {
  closedGame,
  expectLineup,
  expectPlace,
  HAS_LEFT,
  lockGame,
  nextGame,
  NOT_PLAYING,
  REASONS,
  storedLineup,
  storedPlaces,
  TOO_FEW,
  WAITING,
  withLockingSite,
} from "./lineups";
import { button, main, pageSource, runAsOwner, test } from "./pickup";
import { accountsSite } from "./sites";
import { joinTeam, leaveTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const says = (page: Page, text: string) => expect(main(page)).toContainText(text, { useInnerText: true });
/** Checks that there is a lineup on the page, with Juniper as Setter. */
const showsLineup = (page: Page) => expect(main(page)).toContainText(/Lineup\s+Setter\s+Juniper/, { useInnerText: true });
/** Loads the page again, and checks which of these the page says about the reader's own place. */
async function seesPlace(page: Page, place: string, ...reasons: string[]) {
  await page.reload();
  await expectPlace(page, place, ...reasons);
}

test("LOCK-6 LOCK-8 LOCK-10 PREF-5 the captain swaps two players for one who is added, works it out again and publishes, and only then do players see it", { tag: "@quick" }, async ({
  page,
  newPerson,
}) => {
  // Only one lineup is best once Marlowe is in it and Fern isn't.
  const setting = await closedGame({
    Juniper: wants("Setter", "Middle"), Marlowe: NOT_COMING,
    Aster: wants("Outside", "Setter"), Bramble: wants("Outside", "Setter"),
    Clover: wants("Middle", "Outside"), Dahlia: wants("Middle", "Outside"),
    Elder: wants("Opposite", "Outside"), Fern: wants("Libero", "Setter"),
  });
  const { marlowe, team, game } = setting;
  await lockGame(game, { Juniper: "setter", Aster: "outside", Bramble: "outside", Clover: "middle", Dahlia: "middle", Elder: "opposite", Fern: "libero" });
  const captain = await newPerson();
  await openAs(page, marlowe, gamePath(team, game.id));
  await expectPlace(page, NOT_PLAYING, REASONS.cantCome);
  await expect(button(page, CHANGE)).toHaveCount(0);

  await openFormAs(captain, setting);
  await choose(captain, "Fern", OUT);
  await addButton(captain, "Marlowe").click();
  await chooseFor(captain, "Marlowe", "Setter", "Libero");
  await expectNeeded(
    captain, "7 players are coming: 1 Setter, 2 Outside, 2 Middle, 1 Opposite and 1 Libero.",
    "Libero needs 1 more player.", "Marlowe has no place yet.",
  );
  await workOut(captain);
  await expectForm(
    captain,
    "Juniper Setter, Aster Outside, Bramble Outside, Clover Middle, Dahlia Middle, Elder Opposite, Marlowe Libero / Fern",
  );
  await seesPlace(page, NOT_PLAYING, REASONS.cantCome);
  await publish(captain);
  await expectLists(captain, [["Not coming", ["Fern"]]]);
  await seesPlace(page, "You're playing Libero", REASONS.second);
  await expectLineup(page, "Setter Juniper Outside Aster Bramble Middle Clover Dahlia Opposite Elder Libero Marlowe");
});

test("LOCK-6 LOCK-8 LOCK-10 places that the captain chose are only replaced after a question, and the players read who chose them", async ({
  page,
  newPerson,
}) => {
  const setting = await closedGame(SEVEN);
  const { marlowe, team, game } = setting;
  await lockGame(game, SEVEN_PLAN);
  const captain = await newPerson();
  await openFormAs(captain, setting);
  await expectForm(captain, `${SEVEN_FORM} / `);
  // Nothing was chosen, so it doesn't ask.
  await workOut(captain);
  await says(captain, STAYS);
  await expectForm(captain, `${SEVEN_FORM} / `);

  // Marlowe plays Middle instead, and Bramble Outside.
  await choose(captain, "Marlowe", "Middle");
  await expect(main(captain), "it isn't the same anymore").not.toContainText(STAYS);
  await choose(captain, "Bramble", "Outside");
  const swapped = SEVEN_FORM.replace("Marlowe Outside", "Marlowe Middle").replace("Bramble Middle", "Bramble Outside");
  await expectForm(captain, `${swapped} / `);
  for (const answer of ["Go back", YES_REPLACE]) {
    await button(captain, AGAIN).click();
    await says(captain, REPLACES);
    await button(captain, answer).click();
    await expect(main(captain)).not.toContainText(REPLACES);
    await expectForm(captain, `${answer === "Go back" ? swapped : SEVEN_FORM} / `);
  }
  // They are the places it worked out, so they don't count as chosen anymore.
  await expect(button(captain, AGAIN)).toBeEnabled();
  await workOut(captain);
  await says(captain, STAYS);

  await choose(captain, "Marlowe", "Middle");
  await choose(captain, "Bramble", "Outside");
  await publish(captain);
  await openAs(page, marlowe, gamePath(team, game.id));
  await expectPlace(page, "You're playing Middle", REASONS.chosen);
  await expectLineup(page, "Setter Juniper Outside Aster Bramble Middle Marlowe Clover Opposite Dahlia Libero Elder");
  const source = await pageSource(page.context(), gamePath(team, game.id));
  expect(source, "what the captain sees about the others").not.toMatch(/Middle, then|first_choice|missPoints|haveNumbersChanged|example\.com/);

  // A later change still asks. And someone who got their first choice reads that, whoever chose it.
  await openChange(captain);
  await button(captain, AGAIN).click();
  await says(captain, REPLACES);
  await button(captain, "Go back").click();
  await choose(captain, "Marlowe", "Outside");
  await choose(captain, "Bramble", "Middle");
  await publish(captain);
  await seesPlace(page, "You're playing Outside", REASONS.first);
});

test("LOCK-13 LOCK-6 LOCK-8 with fewer than 5 players the captain publishes 'no lineup', and later a lineup again", async ({
  page,
  newPerson,
}) => {
  const setting = await closedGame({ ...SEVEN, Fern: null });
  const { marlowe, team, game } = setting;
  await lockGame(game, SEVEN_PLAN);
  const captain = await newPerson();
  await openAs(page, marlowe, gamePath(team, game.id));
  await openFormAs(captain, setting);
  for (const name of ["Marlowe", "Bramble", "Clover"]) await choose(captain, name, OUT);
  await expectNeeded(captain, "Only 4 players are coming, and it takes 5.");
  await expect(button(captain, AGAIN)).toHaveCount(0);
  await publish(captain, PUBLISH_NONE);
  await says(captain, TOO_FEW.four);
  expect(await storedLineup(game)).toBe("false 4 0");
  await page.reload();
  await says(page, TOO_FEW.four);
  await says(page, REASONS.takenOut);
  await expect(main(page)).not.toContainText(/You're coming|You're playing/);
  await expectLists(page, [
    ["Coming", ["Juniper", "Aster", "Dahlia", "Elder"]],
    ["Not coming", ["Marlowe You", "Bramble", "Clover", "Fern"]],
  ]);

  // They are back, and Fern is added. There is no lineup to start from.
  await openChange(captain);
  await expectForm(
    captain, "Juniper No place yet, Aster No place yet, Dahlia No place yet, Elder No place yet / Marlowe, Bramble, Clover, Fern",
  );
  for (const name of ["Fern", "Marlowe", "Clover"]) await addButton(captain, name).click();
  await expect(button(captain, AGAIN)).toHaveCount(0);
  await workOut(captain, WORK_OUT);
  await publish(captain);
  expect(await storedLineup(game)).toBe("true 7 0");
  await seesPlace(page, "You're playing Outside", REASONS.first);
  await expect(main(page)).not.toContainText("No lineup");
});

test("LOCK-13 LOCK-8 without a lineup, someone whom the captain added reads that instead of their own answer", async ({ page }) => {
  for (const answer of [NOT_COMING, null]) {
    const { juniper, marlowe, team, game } = await closedGame({ Juniper: COMING, Marlowe: answer, Aster: COMING });
    await publishPlan(juniper, game, { Juniper: "-", Marlowe: "-" });
    await openAs(page, marlowe, gamePath(team, game.id));
    await says(page, REASONS.added);
    await expect(main(page)).not.toContainText(/You're not coming|You didn't answer/);
    await expectLists(page, [["Coming", ["Juniper", "Marlowe You"]], ["Not coming", ["Aster"]]]);
  }
});

test("LOCK-6 LOCK-8 someone whom the captain added without choices reads only that, also as a sub", async ({ page }) => {
  const setting = await publishedGame(
    { ...SEVEN, Marlowe: null, Fern: wants("Outside", "Setter") },
    { ...SEVEN_PLAN, Marlowe: "outside sub", Fern: "outside" },
  );
  await openAs(page, setting.marlowe, gamePath(setting.team, setting.game.id));
  await expectPlace(page, "You're a sub at Outside", `${REASONS.added} ${REASONS.shared}`);
});

test("LOCK-11 LOCK-6 the captain is told about an open place, and fills it by working the lineup out again", async ({
  page,
  newPerson,
}) => {
  const setting = await closedGame(SEVEN);
  const { juniper, marlowe, team, game } = setting;
  await lockGame(game, SEVEN_PLAN);
  await openAs(page, juniper, gamePath(team, game.id));
  await expect(main(page)).not.toContainText(HAS_LEFT);
  await leaveTeam(marlowe, team);
  await page.reload();
  await says(page, HAS_LEFT);
  await openChange(page);
  // There is no Libero with 6 players.
  await expectForm(
    page, `${SEVEN_FORM.replace("Marlowe Outside, ", "").replace("Elder Libero", "Elder No place yet")} / `,
  );
  await expectNeeded(
    page, "6 players are coming: 1 Setter, 2 Outside, 2 Middle and 1 Opposite.", "Outside needs 1 more player.", "Elder has no place yet.",
  );
  await workOut(page);
  await publish(page);
  await expect(main(page)).not.toContainText(HAS_LEFT);
  expect(await storedLineup(game)).toBe("true 6 0");

  // By hand, with someone who came back
  const other = await newPerson();
  const second = await closedGame(SEVEN);
  await lockGame(second.game, SEVEN_PLAN);
  await leaveTeam(second.marlowe, second.team);
  await openFormAs(other, second);
  await choose(other, "Elder", "Outside");
  await expectNeeded(other, "6 players are coming: 1 Setter, 2 Outside, 2 Middle and 1 Opposite.");
  await publish(other);
  expect(await storedPlaces(second.game)).toBe(
    "Aster outside, Bramble middle, Clover middle, Dahlia opposite, Elder outside, Juniper setter",
  );
});

test("LOCK-12 M-10 after changing the first game of a day, the captain is told at the second one, until a lineup with the new miss points is there", async ({
  page,
  newPerson,
}) => {
  const five = {
    Juniper: wants("Setter", "Outside"), Marlowe: wants("Outside", "Setter"), Aster: wants("Outside", "Middle"),
    Bramble: wants("Middle", "Setter"), Clover: wants("Middle", "Setter"),
  };
  const plan = { Juniper: "setter", Marlowe: "outside", Aster: "outside", Bramble: "middle", Clover: "middle" };
  const setting = await closedGame(five, 60);
  const { juniper, marlowe, team, game } = setting;
  await lockGame(game, plan);
  const later = await nextGame(juniper, team, five, 120);
  await lockGame(later, plan);
  const captain = await newPerson();
  await openAs(captain, juniper, gamePath(team, later.id));
  await showsLineup(captain);
  await expect(main(captain)).not.toContainText(NUMBERS_CHANGED);

  // Both get their second choice in the first game now.
  await openFormAs(captain, setting);
  await choose(captain, "Juniper", "Outside");
  await choose(captain, "Marlowe", "Setter");
  await publish(captain);
  await expect(main(captain), "not at the first game").not.toContainText(NUMBERS_CHANGED);
  await captain.goto(gamePath(team, later.id));
  await says(captain, NUMBERS_CHANGED);
  await openAs(page, marlowe, gamePath(team, later.id));
  await expectPlace(page, "You're playing Outside", REASONS.first);
  await expect(main(page), "only for the captain").not.toContainText("Miss points have changed");

  await openChange(captain);
  await workOut(captain);
  await says(captain, STAYS_WITH_NEW);
  await publish(captain);
  await expect(main(captain)).not.toContainText(NUMBERS_CHANGED);

  // Going back in the first game brings it back, and it goes when the second one starts.
  await publishPlan(juniper, game, plan);
  await captain.reload();
  await says(captain, NUMBERS_CHANGED);
  await startIn(-1, game);
  await startIn(-1, later);
  await captain.reload();
  await showsLineup(captain);
  await expect(main(captain)).not.toContainText(NUMBERS_CHANGED);
});

test("LOCK-1 LOCK-6 the captain can change the lineup from when answers close until the start, with or without one", async ({
  page,
  newPerson,
}, testInfo) => {
  const setting = await closedGame(SEVEN);
  const { juniper, marlowe, team, game } = setting;
  const [open, cancelled] = await Promise.all([newGame(juniper, team), newGame(juniper, team)]);
  await cancelGame(juniper, await startIn(60, cancelled));
  const captain = await newPerson();
  await openAs(captain, juniper, gamePath(team, open.id));
  await expect(button(captain, "Change game")).toBeVisible();
  await expect(button(captain, CHANGE), "while players can still answer").toHaveCount(0);
  await captain.goto(gamePath(team, cancelled.id));
  await expect(main(captain)).toContainText("Cancelled");
  await expect(button(captain, CHANGE), "for a cancelled game").toHaveCount(0);

  // While the job is late. The captain's lineup is as good as the job's.
  await withLockingSite(testInfo.parallelIndex, [game], async (site) => {
    await openAs(captain, juniper, site + gamePath(team, game.id));
    await says(captain, WAITING);
    await openChange(captain);
    await expectForm(captain, `${SEVEN_FORM.replace(/(\w+) \w+(,|$)/g, "$1 No place yet$2")} / `);
    await workOut(captain, WORK_OUT);
    await expectForm(captain, `${SEVEN_FORM} / `);
    await publish(captain);
    await expect(main(captain)).not.toContainText(WAITING);
  });
  await openAs(page, marlowe, gamePath(team, game.id));
  await expectPlace(page, "You're playing Outside", REASONS.first);
  await expect(button(page, CHANGE), "for a player").toHaveCount(0);

  await startIn(-1, game);
  await openAs(captain, juniper, gamePath(team, game.id));
  await showsLineup(captain);
  await expect(button(captain, CHANGE), "after the start").toHaveCount(0);
});

test("LOCK-6 PREF-5 the captain sees everyone's choices beside their place, and 'Cancel' drops what was changed", async ({ page }) => {
  const setting = await closedGame({ ...SEVEN, Fern: null });
  await lockGame(setting.game, SEVEN_PLAN);
  await openFormAs(page, setting);
  // Once in the lineup, if that is still there, and once in the form.
  await expect.poll(() => main(page).getByText("Opposite, then Outside", { exact: true }).count()).toBeGreaterThan(0);
  // In this order, so that there are never fewer than 7, which would drop the Libero.
  await addButton(page, "Fern").click();
  await chooseFor(page, "Fern", "Setter", "Libero");
  await choose(page, "Marlowe", OUT);
  await choose(page, "Fern", "Outside");
  const changed = SEVEN_FORM.replace("Marlowe Outside, ", "");
  await expectForm(page, `${changed}, Fern Outside / Marlowe`);
  await button(page, "Cancel").click();
  await expectNoForm(page);
  expect(await storedPlaces(setting.game)).toContain("Marlowe outside");
  await openChange(page);
  await expectForm(page, `${SEVEN_FORM} / Fern`);
  await addButton(page, "Fern").click();
  await expect(placeField(page, "Fern")).toBeVisible();
  await expect(main(page).getByText("Fern's choices", { exact: true })).toBeVisible();
});

test("LOCK-6 LOCK-8 someone who is added again after the lineup was worked out without them counts as new", async ({ page }) => {
  const setting = await closedGame({ ...SEVEN, Marlowe: wants("Opposite", "Outside"), Fern: wants("Outside", "Setter") });
  const { marlowe, team, game } = setting;
  await lockGame(game, { ...SEVEN_PLAN, Marlowe: "outside sub", Fern: "outside" });
  // As if the lineup was made with other miss points than there are now.
  await runAsOwner(`update public.lineup_players set miss_points = 7 where game_id = '${game.id}' and user_id = '${marlowe.id}'`);
  await openFormAs(page, setting);
  await choose(page, "Marlowe", OUT);
  await workOut(page);
  await says(page, STAYS);
  await addButton(page, "Marlowe").click();
  await choose(page, "Marlowe", "Outside (sub)");
  // It is the place they had, but now the captain has chosen it.
  await button(page, AGAIN).click();
  await says(page, REPLACES);
  await button(page, "Go back").click();
  await publish(page);
  const stored = await runAsOwner(`
    select concat_ws(' ', position, is_sub::text, is_place_chosen::text, miss_points) from public.lineup_players
    where game_id = '${game.id}' and user_id = '${marlowe.id}'`);
  expect(stored).toBe("outside true true 0");
  await expect(main(page)).not.toContainText(NUMBERS_CHANGED);
  await openAs(page, marlowe, gamePath(team, game.id));
  await expectPlace(page, "You're a sub at Outside", `${REASONS.chosen} ${REASONS.shared}`);
});

test("LOCK-13 LOCK-8 once a game without a lineup has started, nobody reads that the captain added them or took them out", async ({ page }) => {
  const { marlowe, team, game } = await closedGame({ Juniper: COMING, Marlowe: COMING, Aster: NOT_COMING });
  await lockGame(game);
  await openAs(page, marlowe, gamePath(team, game.id));
  await says(page, "You're coming");
  await startIn(-1, game);
  // Their answer goes, but they stay in what was stored.
  await leaveTeam(marlowe, team);
  await joinTeam(marlowe, team.code);
  const expectNothing = async (what: string) => {
    await page.reload();
    await says(page, "No lineup. Only ");
    await expect(main(page), what).not.toContainText(REASONS.added);
    await expect(main(page), what).not.toContainText(REASONS.takenOut);
  };
  await expectNothing("after coming back");

  // Before the start they do. See "without a lineup, someone whom the captain added".
  for (const [plan, reason] of [[{ Juniper: "-", Marlowe: "-" }, REASONS.added], [{ Juniper: "-" }, REASONS.takenOut]] as const) {
    const other = await closedGame({ Juniper: COMING, Marlowe: reason === REASONS.added ? null : COMING, Aster: null });
    await publishPlan(other.juniper, other.game, plan);
    await openAs(page, other.marlowe, gamePath(other.team, other.game.id));
    await says(page, reason);
    await startIn(-1, other.game);
    await expectNothing(reason);
  }
});
