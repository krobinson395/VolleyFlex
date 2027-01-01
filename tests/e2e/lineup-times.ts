// Shared steps for the field "Generate lineup", in the forms for a team and for a game. See "Times, in
// part 3b" in docs/design/locking.md.
import { expect, type Page } from "@playwright/test";
import { shown } from "./games";
import { field, main } from "./pickup";

export const TEAM_NOTE =
  "If a game starts too early for this, its lineup is generated 2 hours before the start. Lineups that are there already don't change.";

type Clock = { day: string; time: string };
const until = (closes: Clock, zone?: string) => `is generated ${shown(closes, zone)}. Players can answer until then.`;
/** What it says under the field for a game. */
export const asSet = (closes: Clock, zone?: string) => `The lineup for this game ${until(closes, zone)}`;
export const notAsSet = (closes: Clock, zone?: string) =>
  `That time doesn't work for this game, so its lineup ${until(closes, zone)}`;
export const AT_ONCE = "There's no time left for answers, so the lineup is generated as soon as you save.";
export const HAS_LINEUP =
  "This game has its lineup already. The time only counts if you undo that or move the game to another day.";

/** Checks that it says this under the field for a game, or nothing with `null`. */
export async function expectNote(page: Page, note: string | null) {
  if (note) await expect(main(page)).toContainText(note, { useInnerText: true });
  const starts = ["The lineup for this game is generated", "That time doesn't work", "There's no time left", "This game has its lineup already"];
  for (const start of starts) {
    if (!note?.startsWith(start)) await expect(main(page)).not.toContainText(start, { useInnerText: true });
  }
}

type When = "As usual for the team" | "On the day of the game" | "The day before" | "Hours before the start";
const AT = "At";
const HOW_LONG = "How long before";
/** The field that says more, if there is one. */
const detailOf = (when: When) =>
  when === "As usual for the team" ? null : when === "Hours before the start" ? HOW_LONG : AT;

/** Chooses when lineups are generated, such as "The day before" and "8:00 PM", or "Hours before the start" and "3 hours". */
export async function chooseTime(page: Page, when: When, detail?: string) {
  await expect(field(page, "Generate lineup")).toBeVisible();
  await field(page, "Generate lineup").selectOption({ label: when });
  const name = detailOf(when);
  if (!name) return;
  // By what it shows, because "PM" can be kept on the same line as the time by a special space.
  const value = await field(page, name).evaluate(
    (select: HTMLSelectElement, text) => [...select.options].find((one) => one.text.replace(/\s/g, " ") === text)?.value,
    detail,
  );
  expect(value, `"${name}" has "${detail}"`).toBeDefined();
  await field(page, name).selectOption(value!);
}

/** Checks what is chosen, and that nothing else is asked. */
export async function expectTime(page: Page, when: When, detail?: string) {
  const chosen = (label: string) =>
    field(page, label).evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.text.replace(/\s/g, " "));
  await expect.poll(() => chosen("Generate lineup")).toBe(when);
  for (const name of [AT, HOW_LONG]) {
    if (name === detailOf(when)) await expect.poll(() => chosen(name), name).toBe(detail);
    else await expect(field(page, name), name).toBeHidden();
  }
}
