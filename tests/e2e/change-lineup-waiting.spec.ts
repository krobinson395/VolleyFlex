// The form for a lineup while "Work it out again" or "Publish" still waits for its answer, and what it
// says once the answer is there. Nothing in the form can be changed in that time, so that nothing gets
// lost. See "Changing the lineup, in part 2" in docs/design/lineups.md.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, holdAnswers, loseNextAnswer } from "./breaking";
import {
  addButton,
  AGAIN,
  choiceField,
  choose,
  chooseFor,
  expectForm,
  expectNeeded,
  expectNoForm,
  openChange,
  openFormAs,
  OUT,
  placeField,
  PUBLISH,
  replacePlaces,
  SEES_NOTHING,
  SEVEN,
  SEVEN_FORM,
  SEVEN_PLAN,
  STAYS,
} from "./change-lineup";
import { closedGame, lockGame, storedPlaces } from "./lineups";
import { button, main, settle, test } from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const WAITING = "Working it out…";
const PUBLISHING = "Publishing…";
const SEVEN_COMING = "7 players are coming: 1 Setter, 2 Outside, 2 Middle, 1 Opposite and 1 Libero.";

/** A form in which Fern comes instead of Marlowe, and has no place yet. Gorse could come too. */
async function start(page: Page) {
  const setting = await closedGame({ ...SEVEN, Fern: null, Gorse: null });
  await lockGame(setting.game, SEVEN_PLAN);
  await openFormAs(page, setting);
  // In this order, so that there are never fewer than 7, which would drop the Libero.
  await addButton(page, "Fern").click();
  await chooseFor(page, "Fern", "Outside", "Setter");
  await choose(page, "Marlowe", OUT);
  return setting;
}
const withFern = (place: string) => `${SEVEN_FORM.replace("Marlowe Outside, ", "")}, Fern ${place} / Gorse, Marlowe`;
const STORED_WITH_FERN =
  "Aster outside, Bramble middle, Clover middle, Dahlia opposite, Elder libero, Fern outside, Juniper setter";

const everything = (page: Page) => [
  placeField(page, "Juniper"), placeField(page, "Fern"),
  choiceField(page, "Fern", "First choice"), choiceField(page, "Fern", "Second choice"),
  addButton(page, "Gorse"), addButton(page, "Marlowe"), button(page, "Cancel"),
];
async function expectOpen(page: Page) {
  for (const one of everything(page)) await expect(one).toBeEnabled();
}
/** Tries everything in the form that could change it, and checks that nothing does. */
async function expectLocked(page: Page, form: string, buttons: string[]) {
  // It is waiting already, so there is nothing to wait for here.
  const soon = { timeout: 1000 };
  for (const one of everything(page)) await expect.soft(one).toBeDisabled(soon);
  for (const name of buttons) await expect.soft(button(page, name), name).toBeDisabled(soon);
  for (const one of everything(page)) {
    // Too soon doesn't count as locked.
    await settle(page);
    const tag = await one.evaluate((element) => element.tagName);
    if (tag === "BUTTON") await one.click({ force: true });
    await one.focus();
    // In a list, this chooses the last one, which is "Not coming" in a list of places.
    await page.keyboard.press(tag === "BUTTON" ? "Enter" : "End");
  }
  for (const name of buttons) await button(page, name).click({ force: true });
  await settle(page);
  await expect(main(page)).toContainText(SEES_NOTHING);
  await expectForm(page, form);
  await expect(choiceField(page, "Fern", "First choice")).toHaveValue("outside");
  await expect(choiceField(page, "Fern", "Second choice")).toHaveValue("setter");
}

test("LOCK-6 while the lineup is being worked out, nothing in the form can be changed, and afterwards it all fits together", async ({ page }) => {
  const { game } = await start(page);
  const before = await storedPlaces(game);
  await expectOpen(page);
  const [answer] = await holdAnswers(page, 1);
  await button(page, AGAIN).click();
  await answer.isDone();
  await expectLocked(page, withFern("No place yet"), [WAITING, PUBLISH]);
  await answer.arrives();
  await expectForm(page, withFern("Outside"));
  await expectNeeded(page, SEVEN_COMING);
  await expectOpen(page);
  await expect(button(page, AGAIN)).toBeEnabled();
  expect(await storedPlaces(game), "nothing is published yet").toBe(before);
  await button(page, PUBLISH).click();
  await expectNoForm(page);
  expect(await storedPlaces(game)).toBe(STORED_WITH_FERN);
});

test("LOCK-6 LOCK-10 while a lineup is being published, nothing in the form can be changed", async ({ page }) => {
  const { game } = await start(page);
  await choose(page, "Fern", "Outside");
  const [answer] = await holdAnswers(page, 1);
  await button(page, PUBLISH).click();
  await answer.isDone();
  await expectLocked(page, withFern("Outside"), [PUBLISHING, AGAIN]);
  await answer.arrives();
  await expectNoForm(page);
  expect(await storedPlaces(game)).toBe(STORED_WITH_FERN);
  // The next form has what was published, and nothing of what was tried in between.
  await openChange(page);
  await expectForm(page, `${withFern("Outside").split(" / ")[0]} / Marlowe, Gorse`);
});

test("LOCK-6 QUAL-1 after 'Yes, replace them', the message that the lineup stays the same is on the screen", async ({ page }) => {
  const setting = await closedGame(SEVEN);
  // The captain turns this into the best one by hand, so working it out changes nothing.
  await lockGame(setting.game, { ...SEVEN_PLAN, Aster: "middle", Bramble: "outside" });
  await openFormAs(page, setting);
  await choose(page, "Aster", "Outside");
  await choose(page, "Bramble", "Middle");
  await replacePlaces(page);
  const message = main(page).getByText(STAYS, { exact: true });
  await expect(message).toBeVisible();
  await expectForm(page, `${SEVEN_FORM} / `);
  // The page can still move until the buttons can be pressed.
  await expect(button(page, AGAIN)).toBeEnabled();
  await settle(page);
  await expect(message).toBeInViewport({ ratio: 1 });
  await expect(button(page, AGAIN)).toBeEnabled();
  await expect(message, "and it stays there").toBeInViewport({ ratio: 1 });
});

test("LOCK-6 QUAL-1 after a lost answer to 'Yes, replace them', the message is on the screen and the form stays", async ({ page }) => {
  await start(page);
  await choose(page, "Dahlia", "Libero");
  await choose(page, "Elder", "Opposite");
  const entered = await main(page).getByRole("combobox").evaluateAll((all) => all.map((one) => (one as HTMLSelectElement).value));
  await loseNextAnswer(page);
  await replacePlaces(page);
  const message = connectionProblem(page);
  await expect(message).toBeVisible();
  await expectOpen(page);
  await settle(page);
  const now = await main(page).getByRole("combobox").evaluateAll((all) => all.map((one) => (one as HTMLSelectElement).value));
  expect(now).toEqual(entered);
  await expect(message).toBeInViewport({ ratio: 1 });
});
