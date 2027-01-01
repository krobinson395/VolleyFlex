// Shared steps for the browser tests in which the captain changes a lineup. See "Changing the
// lineup, in part 2" in docs/design/lineups.md.
import { expect, type Page } from "@playwright/test";
import { type Account } from "./accounts";
import { gamePath, type Answer, type Game, type Position } from "./games";
import { closedGame, type Answers, type Plan, type Setting } from "./lineups";
import { button, main, pageWorks, visibleText } from "./pickup";
import { callAs, openAs } from "./teams";

// What the form and the pages say

export const CHANGE = "Change lineup";
export const AGAIN = "Work it out again";
/** The same button while there is no lineup to start from. */
export const WORK_OUT = "Work it out";
export const PUBLISH = "Publish";
export const PUBLISH_NONE = "Publish without a lineup";
export const REPLACES = "This replaces the places you chose.";
export const YES_REPLACE = "Yes, replace them";
export const SEES_NOTHING = "Your team sees nothing until you publish.";
export const STAYS = "The lineup stays the same, because nothing has changed.";
export const STAYS_WITH_NEW = "The lineup stays the same, also with the new miss points.";
export const INCOMPLETE = "This lineup isn't complete yet.";
export const LINEUP_CHANGED =
  'This lineup has changed since you opened it, so nothing was published. Press "Cancel" to see how it is now.';
export const MAYBE_PUBLISHED = "We got no answer. The lineup may have been published. Trying again is safe.";
export const NUMBERS_CHANGED = "Miss points have changed since this lineup was made. You can work it out again.";
export const NO_PLACE = "No place yet";
export const OUT = "Not coming";

// Teams and games

export const wants = (first: Position, second: Position, sub = false): Answer => ({ isComing: true, first, second, sub });
/**
 * Seven players for whom only one lineup is best, and who all get their first choice in it.
 * `SEVEN_PLAN` is that lineup.
 */
export const SEVEN: Answers = {
  Juniper: wants("Setter", "Middle"),
  Marlowe: wants("Outside", "Setter"),
  Aster: wants("Outside", "Middle"),
  Bramble: wants("Middle", "Outside"),
  Clover: wants("Middle", "Setter"),
  Dahlia: wants("Opposite", "Outside"),
  Elder: wants("Libero", "Opposite"),
};
export const SEVEN_PLAN: Plan = {
  Juniper: "setter", Marlowe: "outside", Aster: "outside", Bramble: "middle", Clover: "middle", Dahlia: "opposite", Elder: "libero",
};
/** What the form shows for it. */
export const SEVEN_FORM =
  "Juniper Setter, Marlowe Outside, Aster Outside, Bramble Middle, Clover Middle, Dahlia Opposite, Elder Libero";

type Draft = { version: string | null; players: { id: string; name: string; missPoints: number; subAppearances: number }[] };
/**
 * What the site sends to publish a lineup, as in "publish_lineup('…', '…', '[…]')". Only the
 * players in the plan are coming. With fewer than 5, their places don't count.
 */
export async function publishCall(captain: Account, { id }: Game, plan: Plan) {
  const { version, players }: Draft = await callAs(captain, "get_lineup_draft", { p_game_id: id });
  const isFew = Object.keys(plan).length < 5;
  const sent = Object.entries(plan).map(([name, place]) => {
    const { id: playerId, missPoints, subAppearances } = players.find((one) => one.name === name)!;
    const [position, sub] = place.split(" ");
    return {
      playerId, position: isFew ? null : position, isSub: !isFew && sub === "sub", isPlaceChosen: false,
      firstChoice: null, secondChoice: null, missPoints, subAppearances,
    };
  });
  return {
    args: { p_game_id: id, p_version: version, p_players: sent },
    sql: `publish_lineup('${id}', ${version ? `'${version}'` : "null"}, '${JSON.stringify(sent)}')`,
  };
}
/** Publishes a lineup as the captain, without the website. */
export const publishPlan = async (captain: Account, game: Game, plan: Plan) =>
  callAs(captain, "publish_lineup", (await publishCall(captain, game, plan)).args);

// The form

/** The list of places for a player in the form. Nothing else on the page has such a list. */
export const placeField = (page: Page, name: string) =>
  main(page)
    .getByRole("combobox", { name: new RegExp(`^${name}\\b`) })
    .filter({ has: page.locator("option", { hasText: NO_PLACE }) });
export const choose = (page: Page, name: string, place: string) =>
  placeField(page, name).selectOption({ label: place });
/** The places that the list for a player has. */
export const optionsFor = (page: Page, name: string) =>
  placeField(page, name).evaluate((select: HTMLSelectElement) => [...select.options].map(({ text }) => text.trim()));

/** The button for someone who isn't coming, which only says "Add". */
export const addButton = (page: Page, name: string) =>
  main(page)
    .locator("li, div")
    .filter({ hasText: new RegExp(`^\\s*${name}\\s*Add\\s*$`) })
    .last()
    .getByRole("button", { name: /^Add\b/ });

/** One of the two fields in the box with the choices of a player whom the captain added. */
export const choiceField = (page: Page, name: string, field: "First choice" | "Second choice") =>
  main(page)
    .locator("fieldset, section, div, li")
    .filter({ has: page.getByText(`${name}'s choices`, { exact: true }) })
    .filter({ has: page.locator("option", { hasText: "Fill (any position)" }) })
    .last()
    .getByLabel(field, { exact: true });
export async function chooseFor(page: Page, name: string, first: Position, second?: Position) {
  await choiceField(page, name, "First choice").selectOption({ label: first });
  if (second) await choiceField(page, name, "Second choice").selectOption({ label: second });
}

/** What is in the form, such as "Juniper Setter, Aster No place yet / Fern". */
const formState = (page: Page) =>
  main(page).evaluate((root, noPlace) => {
    const firstWords = (element: Element): string => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) =>
        node.parentElement!.closest("select, button") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
      );
      while (walker.nextNode()) if (walker.currentNode.textContent!.trim()) return walker.currentNode.textContent!.trim();
      return "";
    };
    const coming = [...root.querySelectorAll("select")]
      .filter((select) => select.checkVisibility() && [...select.options].some(({ text }) => text.trim() === noPlace))
      .map((select) => `${firstWords(select.labels[0])} ${select.selectedOptions[0]?.text.trim()}`);
    const others = [...root.querySelectorAll("button")]
      .filter((button) => button.checkVisibility() && button.innerText.trim() === "Add")
      .map((button) => {
        let row = button.parentElement!;
        while (!firstWords(row)) row = row.parentElement!;
        return firstWords(row);
      });
    return `${coming.join(", ")} / ${others.join(", ")}`;
  }, NO_PLACE);
export async function expectForm(page: Page, expected: string | RegExp) {
  const state = expect.poll(() => formState(page), "the form");
  await (typeof expected === "string" ? state.toBe(expected) : state.toMatch(expected));
}
/** Checks that the form is closed. */
export async function expectNoForm(page: Page) {
  await expect(main(page).getByText(SEES_NOTHING, { exact: true })).toHaveCount(0);
  expect(await formState(page)).toBe(" / ");
}

const PROBLEM = /^((Setter|Outside|Middle|Opposite|Libero) (needs|has) .*|.* (has|have) no place yet\.)$/;
/** Checks what is needed, and every line about what doesn't fit, in this order. */
export async function expectNeeded(page: Page, needed: string, ...problems: string[]) {
  await expect(main(page)).toContainText(needed, { useInnerText: true });
  await expect
    .poll(async () => (await visibleText(page)).split("\n").map((line) => line.trim()).filter((line) => PROBLEM.test(line)))
    .toEqual(problems);
}

/** Opens the form on a page that is there already. */
export async function openChange(page: Page) {
  await expect(button(page, CHANGE)).toBeVisible();
  await pageWorks(page);
  await button(page, CHANGE).click();
  await expect(main(page).getByText(SEES_NOTHING, { exact: true })).toBeVisible();
}
/** Opens the page of a game for the captain, and then the form. */
export async function openFormAs(page: Page, { juniper, team, game }: Setting, site = "") {
  await openAs(page, juniper, site + gamePath(team, game.id));
  await openChange(page);
}
/** Publishes what is in the form, which then closes. */
export async function publish(page: Page, name: typeof PUBLISH | typeof PUBLISH_NONE = PUBLISH) {
  await button(page, name).click();
  await expectNoForm(page);
  await expect(button(page, CHANGE)).toBeVisible();
}
/** Works the lineup out, and waits for the answer. */
export async function workOut(page: Page, name: typeof AGAIN | typeof WORK_OUT = AGAIN) {
  await button(page, name).click();
  await expect(button(page, name)).toBeEnabled();
}

/** The same when the captain has chosen places. Doesn't wait for the answer. */
export async function replacePlaces(page: Page) {
  await button(page, AGAIN).click();
  await expect(main(page)).toContainText(REPLACES);
  await button(page, YES_REPLACE).click();
}

/** A game with this lineup, made by the captain without the website. */
export async function publishedGame(answers: Answers, plan: Plan, minutes?: number): Promise<Setting> {
  const setting = await closedGame(answers, minutes);
  await publishPlan(setting.juniper, setting.game, plan);
  return setting;
}
