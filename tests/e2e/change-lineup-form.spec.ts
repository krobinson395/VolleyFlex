// The form in which the captain changes a lineup: which places there are, what it says is needed,
// and the choices of players who are added. See "Changing the lineup, in part 2" in
// docs/design/lineups.md. Every text about what is needed is in
// tests/unit/accounts/lineup-form.test.ts.
import { expect, type Page } from "@playwright/test";
import {
  addButton,
  AGAIN,
  choiceField,
  choose,
  chooseFor,
  expectForm,
  expectNeeded,
  INCOMPLETE,
  NO_PLACE,
  openChange,
  openFormAs,
  optionsFor,
  OUT,
  PUBLISH,
  PUBLISH_NONE,
  publish,
  publishedGame,
  SEES_NOTHING,
  SEVEN,
  SEVEN_FORM,
  SEVEN_PLAN,
} from "./change-lineup";
import { COMING, expectSaidBeside, FILL, NOT_COMING } from "./games";
import { closedGame, lockGame, storedLineup, storedPlaces } from "./lineups";
import { button, main, runAsOwner, settle, test } from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const STARTERS = ["Setter", "Outside", "Middle", "Opposite", "Libero"];
const SUBS = ["Outside (sub)", "Middle (sub)", "Opposite (sub)", "Libero (sub)"];
const REST = [NO_PLACE, OUT];
const choices = (page: Page, name: string) => main(page).getByText(`${name}'s choices`, { exact: true });
/** What is stored about what someone wanted, such as "setter libero added". */
const storedChoices = ({ id }: { id: string }, name: string) =>
  runAsOwner(`
    select concat_ws(' ', l.first_choice, l.second_choice, case when l.is_added then 'added' end)
    from public.lineup_players l join public.profiles p using (user_id) where l.game_id = '${id}' and p.display_name = '${name}'`);

test("LOCK-6 LOCK-7 LOCK-13 the places follow how many are coming, from 8 down to 4 and up again", async ({ page }) => {
  const setting = await publishedGame({ ...SEVEN, Fern: COMING }, { ...SEVEN_PLAN, Fern: "outside sub" });
  await openFormAs(page, setting);
  await expectForm(page, `${SEVEN_FORM}, Fern Outside (sub) / `);
  await expectNeeded(page, "8 players are coming: 1 Setter, 2 Outside, 2 Middle, 1 Opposite, 1 Libero and 1 sub.");
  expect(await optionsFor(page, "Fern")).toEqual([...STARTERS, ...SUBS, ...REST]);

  await choose(page, "Marlowe", OUT);
  await expectForm(page, `${SEVEN_FORM.replace("Marlowe Outside, ", "")}, Fern No place yet / Marlowe`);
  await expectNeeded(
    page, "7 players are coming: 1 Setter, 2 Outside, 2 Middle, 1 Opposite and 1 Libero.",
    "Outside needs 1 more player.", "Fern has no place yet.",
  );
  expect(await optionsFor(page, "Fern")).toEqual([...STARTERS, ...REST]);

  await choose(page, "Aster", OUT);
  await expectNeeded(
    page, "6 players are coming: 1 Setter, 2 Outside, 2 Middle and 1 Opposite.",
    "Outside needs 2 more players.", "Elder and Fern have no place yet.",
  );
  expect(await optionsFor(page, "Elder")).toEqual([...STARTERS.slice(0, 4), ...REST]);

  await choose(page, "Juniper", OUT);
  await expectForm(
    page, "Bramble Middle, Clover Middle, Dahlia No place yet, Elder No place yet, Fern No place yet / Marlowe, Aster, Juniper",
  );
  await expectNeeded(
    page, "5 players are coming: 1 Setter, 2 Outside and 2 Middle.",
    "Setter needs 1 more player.", "Outside needs 2 more players.", "Dahlia, Elder and Fern have no place yet.",
  );
  expect(await optionsFor(page, "Dahlia")).toEqual([...STARTERS.slice(0, 3), ...REST]);

  await choose(page, "Dahlia", OUT);
  await expectNeeded(page, "Only 4 players are coming, and it takes 5.");
  expect(await optionsFor(page, "Elder"), "as with 5").toEqual([...STARTERS.slice(0, 3), ...REST]);
  await expect(button(page, PUBLISH_NONE)).toBeVisible();
  await expect(button(page, PUBLISH)).toHaveCount(0);
  for (const name of ["Bramble", "Clover", "Elder"]) await choose(page, name, OUT);
  await expectNeeded(page, "Only 1 player is coming, and it takes 5.");
  await choose(page, "Fern", OUT);
  await expectNeeded(page, "Nobody is coming, and it takes 5.");
  await expect(button(page, PUBLISH_NONE)).toBeVisible();

  // Whoever is added goes to the end.
  for (const name of ["Marlowe", "Juniper", "Aster", "Clover", "Bramble"]) await addButton(page, name).click();
  const back = ["Marlowe", "Juniper", "Aster", "Clover", "Bramble"].map((name) => `${name} No place yet`).join(", ");
  await expectForm(page, `${back} / Dahlia, Elder, Fern`);
  await expect(button(page, AGAIN)).toBeVisible();
  await expect(button(page, PUBLISH)).toBeVisible();
  await expect(choices(page, "Marlowe"), "they have answered themselves").toHaveCount(0);
});

/**
 * Presses "Publish" while something doesn't fit. The design doesn't say whether the button looks as
 * if it can be pressed then, so this doesn't wait for that, only until the pause is over.
 */
async function tryToPublish(page: Page) {
  await settle(page);
  await button(page, PUBLISH).click({ force: true });
}

test("LOCK-7 LOCK-10 a lineup that doesn't fit isn't published, and the form says what is missing", async ({ page }) => {
  const setting = await publishedGame({ ...SEVEN, Fern: COMING }, { ...SEVEN_PLAN, Fern: "outside sub" });
  const before = await storedPlaces(setting.game);
  await openFormAs(page, setting);
  await choose(page, "Juniper", "Outside");
  const needed = "8 players are coming: 1 Setter, 2 Outside, 2 Middle, 1 Opposite, 1 Libero and 1 sub.";
  await expectNeeded(page, needed, "Setter needs 1 more player.", "Outside has 1 player too many.");
  await tryToPublish(page);
  await expect(main(page)).toContainText(INCOMPLETE);
  await expectNeeded(page, needed, "Setter needs 1 more player.", "Outside has 1 player too many.");
  await choose(page, "Juniper", NO_PLACE);
  await expectNeeded(page, needed, "Setter needs 1 more player.", "Juniper has no place yet.");
  await tryToPublish(page);
  await expect(main(page)).toContainText(INCOMPLETE);
  await expect(main(page)).toContainText(SEES_NOTHING);
  expect(await storedPlaces(setting.game)).toBe(before);

  await choose(page, "Juniper", "Setter");
  await expectNeeded(page, needed);
  await expect(main(page)).not.toContainText(INCOMPLETE);
  await publish(page);
});

test("LOCK-6 the captain enters choices only for players who didn't say that they're coming, and the matching uses them", async ({ page }) => {
  const setting = await closedGame({ ...SEVEN, Fern: null, Gorse: NOT_COMING });
  const { game } = setting;
  await lockGame(game, SEVEN_PLAN);
  await openFormAs(page, setting);
  await addButton(page, "Gorse").click();
  await expect(choices(page, "Gorse")).toBeVisible();
  await expect(main(page)).toContainText("You added Gorse. Choose what they'd like to play, or leave Fill.");
  await expect(choiceField(page, "Gorse", "First choice")).toHaveValue("fill");
  await expect(choiceField(page, "Gorse", "Second choice")).toBeHidden();
  await addButton(page, "Fern").click();

  // Each has a box of their own.
  await chooseFor(page, "Fern", "Libero", FILL);
  await chooseFor(page, "Gorse", "Setter");
  await expect(choiceField(page, "Fern", "First choice")).toHaveValue("libero");
  for (const press of [AGAIN, PUBLISH]) {
    if (press === PUBLISH) {
      await choose(page, "Gorse", "Outside (sub)");
      await choose(page, "Fern", "Libero (sub)");
    }
    await button(page, press).click();
    await expectSaidBeside(choiceField(page, "Gorse", "Second choice"), "Choose a second position, or Fill.");
    await expect(main(page)).toContainText(SEES_NOTHING);
    expect(await storedLineup(game), press).toBe("true 7 0");
  }
  await chooseFor(page, "Gorse", "Setter", "Opposite");

  // Changing your mind about whether they come keeps what was chosen.
  await choose(page, "Gorse", OUT);
  await expect(choices(page, "Gorse")).toHaveCount(0);
  await addButton(page, "Gorse").click();
  await expect(choiceField(page, "Gorse", "First choice")).toHaveValue("setter");
  await expect(choiceField(page, "Gorse", "Second choice")).toHaveValue("opposite");
  await choose(page, "Gorse", "Opposite (sub)");
  await publish(page);
  expect(await storedChoices(game, "Gorse")).toBe("setter opposite added");
  expect(await storedChoices(game, "Fern")).toBe("libero fill added");
  expect(await storedChoices(game, "Marlowe")).toBe("outside setter");

  // They are still there, and can be changed.
  await openChange(page);
  await expectForm(page, `${SEVEN_FORM}, Fern Libero (sub), Gorse Opposite (sub) / `);
  await expect(choiceField(page, "Gorse", "Second choice")).toHaveValue("opposite");
  await expect(choiceField(page, "Fern", "Second choice")).toHaveValue("fill");
  await expect(choices(page, "Marlowe")).toHaveCount(0);
  await chooseFor(page, "Gorse", FILL);
  await expect(choiceField(page, "Gorse", "Second choice")).toBeHidden();
  await publish(page);
  expect(await storedChoices(game, "Gorse")).toBe("fill added");
});
