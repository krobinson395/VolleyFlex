// Shared steps for the tests in which the captain generates a lineup before its time, and undoes
// that. See "Generate now, in part 3a" in docs/design/locking.md.
import { expect, type Page } from "@playwright/test";
import { publishPlan } from "./change-lineup";
import { shown, type Game } from "./games";
import { openGame, type Answers, type Plan, type Setting } from "./lineups";
import { button, main, pageWorks, runAsOwner } from "./pickup";
import { callAs } from "./teams";

export const GENERATE = "Generate lineup now";
export const YES_GENERATE = "Yes, generate it";
export const UNDO = "Undo lineup";
export const YES_UNDO = "Yes, undo it";
export const GO_BACK = "Go back";
export const TOO_FEW_TO_GENERATE = "Only 4 players are coming, and it takes 5.";
export const TOO_FEW_BY_NOW = "Only 4 players are coming by now, and it takes 5. Nothing was generated.";
export const NOTHING_GENERATED =
  "This game has moved to another day, so nothing was generated. Check the new day first.";
export const NOTHING_UNDONE =
  'This lineup has changed since you opened it, so nothing was undone. Press "Go back" to see how it is now.';
export const TOO_LATE = "It's too late to undo this lineup. You can still change it until the game starts.";
export const MAYBE_WORKED = "We got no answer. It may have worked. Trying again is safe.";

/** Until when answers are open, and a lineup can be undone. Every game of `openGame` is in the evening. */
export const normalTime = ({ day }: Game) => shown({ day, time: "08:00" });

/** Checks what the page says, also when it is split over several paragraphs. */
export async function says(page: Page, ...texts: string[]) {
  for (const text of texts) await expect(main(page)).toContainText(text, { useInnerText: true });
}

/** Presses the button that asks one of the two questions. */
export async function ask(page: Page, name: typeof GENERATE | typeof UNDO) {
  await expect(button(page, name)).toBeVisible();
  await pageWorks(page);
  await button(page, name).click();
  await expect(button(page, GO_BACK)).toBeVisible();
}
/** Generates the lineup, or undoes it, with both presses. */
export async function generate(page: Page) {
  await ask(page, GENERATE);
  await button(page, YES_GENERATE).click();
  await expect(button(page, UNDO)).toBeVisible();
}
export async function undo(page: Page) {
  await ask(page, UNDO);
  await button(page, YES_UNDO).click();
  await expect(button(page, GENERATE)).toBeVisible();
}

// Without the website

/** A game whose answers the captain closed early. With a plan, it also has that lineup. */
export async function earlyGame(answers: Answers, plan?: Plan): Promise<Setting> {
  const setting = await openGame(answers);
  const { juniper, game } = setting;
  await callAs(juniper, "close_answers", { p_game_id: game.id, p_day: game.day });
  if (plan) await publishPlan(juniper, game, plan);
  return setting;
}

/** The version of a game's lineup, or nothing without one. */
export const storedVersion = ({ id }: Game) => runAsOwner(`select version from public.lineups where game_id = '${id}'`);

/** Such as "open until 2027-01-14 08:00", or "closed, undo until 2027-01-14 08:00". */
export const storedTimes = ({ id }: Game) =>
  runAsOwner(`
    select case when answers_close_at > now() then 'open until ' else 'closed, undo until ' end
      || coalesce(to_char(case when answers_close_at > now() then answers_close_at else would_close_at end
        at time zone 'America/Denver', 'YYYY-MM-DD HH24:MI'), 'never')
      || case when answers_close_at > now() and would_close_at is not null then ', but marked as early' else '' end
    from public.games where id = '${id}'`);
