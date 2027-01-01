// Publishing a lineup, or working it out, from a form that was opened before something else
// happened, and answers that get lost. See "Changing the lineup, in part 2" in
// docs/design/lineups.md, and "Rules" in docs/design/schedule.md. Two things at the very same
// moment are in change-lineup-same-moment.spec.ts.
import { expect, type Page } from "@playwright/test";
import { loseNextAnswer, loseNextForm } from "./breaking";
import {
  AGAIN,
  CHANGE,
  choose,
  expectForm,
  expectNoForm,
  LINEUP_CHANGED,
  MAYBE_PUBLISHED,
  openChange,
  openFormAs,
  OUT,
  PUBLISH,
  PUBLISH_NONE,
  publish,
  publishPlan,
  replacePlaces,
  SEES_NOTHING,
  SEVEN,
  SEVEN_FORM,
  SEVEN_PLAN,
} from "./change-lineup";
import {
  cancelGame,
  dayIn,
  GAME_UNAVAILABLE,
  HAS_STARTED,
  moveGame,
  startIn,
  WAS_CANCELLED,
} from "./games";
import { closedGame, lockGame, storedPlaces, type Setting } from "./lineups";
import { button, main, runAsOwner, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { deleteTeam, handOver } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const says = (page: Page, text: string) => expect(main(page)).toContainText(text, { useInnerText: true });
/** A locked game of seven, with one more player who didn't answer. */
async function lockedGame() {
  const setting = await closedGame({ ...SEVEN, Fern: null });
  await lockGame(setting.game, SEVEN_PLAN);
  return setting;
}
/** Swaps two players in the form, without publishing. */
async function swap(page: Page) {
  await choose(page, "Aster", "Middle");
  await choose(page, "Bramble", "Outside");
}
const SWAPPED = SEVEN_FORM.replace("Aster Outside", "Aster Middle").replace("Bramble Middle", "Bramble Outside");
const STORED = "Aster outside, Bramble middle, Clover middle, Dahlia opposite, Elder libero, Juniper setter, Marlowe outside";
const STORED_SWAPPED = STORED.replace("Aster outside", "Aster middle").replace("Bramble middle", "Bramble outside");
/** Every version that a game's lineup has now. */
const version = ({ id }: { id: string }) => runAsOwner(`select version from public.lineups where game_id = '${id}'`);

/** Presses "Cancel", and waits until the page shows how things are now. */
async function cancelTo(page: Page, showsNow: () => Promise<unknown>) {
  await button(page, "Cancel").click();
  await expect(main(page).getByText(SEES_NOTHING, { exact: true })).toHaveCount(0);
  await showsNow();
}

test("LOCK-10 LOCK-6 a form in one tab never undoes what was published in another", async ({ page }) => {
  const setting = await lockedGame();
  await openFormAs(page, setting);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await openChange(other);
  await swap(other);
  await publish(other);

  await choose(page, "Dahlia", "Libero");
  await choose(page, "Elder", "Opposite");
  for (const times of ["once", "twice"]) {
    await button(page, PUBLISH).click();
    await expect(told(page, LINEUP_CHANGED), times).toBeVisible();
    expect(await storedPlaces(setting.game), times).toBe(STORED_SWAPPED);
  }
  await cancelTo(page, () => expect(button(page, CHANGE)).toBeVisible());
  await openChange(page);
  await expectForm(page, `${SWAPPED} / Fern`);

  // Working it out says so too, and keeps the form.
  await publishPlan(setting.juniper, setting.game, SEVEN_PLAN);
  await replacePlaces(page);
  await expect(told(page, LINEUP_CHANGED)).toBeVisible();
  await expectForm(page, `${SWAPPED} / Fern`);
});

test("LOCK-6 SCH-3 SCH-4 TEAM-2 TEAM-9 when the game can't be changed anymore, publishing and working it out say so or show how it is now", async ({
  newPerson,
}) => {
  type Case = [
    what: string,
    meanwhile: (setting: Setting) => Promise<unknown>,
    message: string | null,
    showsNow: (page: Page) => Promise<unknown>,
  ];
  const noButton = (page: Page) => expect(button(page, CHANGE)).toHaveCount(0);
  const cases: Case[] = [
    ["starts", ({ game }) => startIn(-1, game), HAS_STARTED, noButton],
    ["is cancelled", ({ juniper, game }) => cancelGame(juniper, game), WAS_CANCELLED, async (page) => {
      await says(page, "Cancelled");
      await noButton(page);
    }],
    // That clears the answers and the lineup, and opens answers again.
    ["moves", ({ juniper, team, game }) => moveGame(juniper, team, game, dayIn(9)), LINEUP_CHANGED, async (page) => {
      await says(page, "You can answer until then.");
      await noButton(page);
    }],
    ["has another captain", ({ juniper, team }) => handOver(juniper, team, "Marlowe"), null, async (page) => {
      await expect(button(page, "Change game")).toHaveCount(0);
      await noButton(page);
    }],
    ["is deleted", ({ juniper, team }) => deleteTeam(juniper, team), null, (page) => says(page, GAME_UNAVAILABLE)],
  ];
  await Promise.all(
    cases.flatMap((one) => [PUBLISH, AGAIN].map((press) => [one, press] as const)).map(async ([[what, meanwhile, message, showsNow], press]) => {
      const setting = await lockedGame();
      const page = await newPerson();
      await openFormAs(page, setting);
      if (press === PUBLISH) await swap(page);
      await meanwhile(setting);
      const before = await storedPlaces(setting.game);
      await button(page, press).click();
      // Working it out reads the draft, and there is none then. So it may also just show the page.
      if (message && press === PUBLISH) {
        await expect(told(page, message), `${press}, and the game ${what}`).toBeVisible();
        await cancelTo(page, () => showsNow(page));
      } else {
        await expectNoForm(page);
        await showsNow(page);
      }
      expect(await storedPlaces(setting.game), what).toBe(before);
    }),
  );
});

test("LOCK-10 a lost answer to 'Publish' says that it may have worked, and trying again publishes it once", async ({ newPerson }) => {
  await Promise.all(
    (["the answer", "the form"] as const).map(async (lost) => {
      const setting = await lockedGame();
      const page = await newPerson();
      await openFormAs(page, setting);
      await swap(page);
      await (lost === "the answer" ? loseNextAnswer : loseNextForm)(page);
      await button(page, PUBLISH).click();
      await expect(told(page, MAYBE_PUBLISHED), lost).toBeVisible();
      await expectForm(page, `${SWAPPED} / Fern`);
      expect(await storedPlaces(setting.game), lost).toBe(lost === "the answer" ? STORED_SWAPPED : STORED);
      const made = await version(setting.game);
      await publish(page);
      expect(await storedPlaces(setting.game), lost).toBe(STORED_SWAPPED);
      if (lost === "the answer") expect(await version(setting.game), "nothing was published again").toBe(made);
    }),
  );
  // "Cancel" shows what was really published.
  const setting = await lockedGame();
  const page = await newPerson();
  await openFormAs(page, setting);
  for (const name of ["Aster", "Bramble", "Clover"]) await choose(page, name, OUT);
  await loseNextAnswer(page);
  await button(page, PUBLISH_NONE).click();
  await expect(told(page, MAYBE_PUBLISHED)).toBeVisible();
  await cancelTo(page, () => says(page, "No lineup. Only 4 players are coming, and it takes 5."));
});
