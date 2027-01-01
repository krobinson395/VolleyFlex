// Publishing a lineup, or working it out, from a form that was opened before something else
// happened, and answers that get lost. See "Changing the lineup, in part 2" in
// docs/design/lineups.md, and "Rules" in docs/design/schedule.md. Two things at the very same
// moment are in change-lineup-same-moment.spec.ts.
import { expect, type Page } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import { connectionProblem, loseNextAnswer, loseNextForm, withBreakableDatabase } from "./breaking";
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
  STAYS,
  workOut,
  WORK_OUT,
} from "./change-lineup";
import { cancelGame, COMING, dayIn, GAME_UNAVAILABLE, gamePath, HAS_STARTED, moveGame, startIn, WAS_CANCELLED } from "./games";
import { closedGame, lockGame, storedLineup, storedPlaces, type Setting } from "./lineups";
import { button, main, runAsOwner, test, told } from "./pickup";
import { accountsSettings, accountsSite } from "./sites";
import { deleteTeam, handOver, leaveTeam, openAs, removePlayer } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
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

test("LOCK-11 LOCK-6 when someone leaves while the form is open, only a lineup with them is refused", async ({ newPerson }) => {
  await Promise.all(
    (["leaves", "is removed"] as const).map(async (way) => {
      const setting = await lockedGame();
      const { juniper, marlowe, team, game } = setting;
      const page = await newPerson();
      await openFormAs(page, setting);
      await swap(page);
      if (way === "leaves") await leaveTeam(marlowe, team);
      else await removePlayer(juniper, team, "Marlowe");
      await button(page, PUBLISH).click();
      await expect(told(page, LINEUP_CHANGED), way).toBeVisible();
      await replacePlaces(page);
      await expect(told(page, LINEUP_CHANGED), way).toBeVisible();
      expect(await storedPlaces(game), way).toBe(STORED.replace(", Marlowe outside", ""));
      // Without them it isn't in the way.
      await choose(page, "Marlowe", OUT);
      await replacePlaces(page);
      await expectForm(page, /^(?!.*No place yet)Juniper .* \/ Fern, Marlowe$/);
      await publish(page);
      expect(await storedLineup(game), way).toBe("true 6 0");
    }),
  );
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

test("LOCK-3 LOCK-10 when the job makes the lineup while the captain's form is open, the captain's isn't published", async ({ page }) => {
  const setting = await closedGame(SEVEN);
  await openFormAs(page, setting);
  await workOut(page, WORK_OUT);
  await choose(page, "Aster", "Middle");
  await choose(page, "Bramble", "Outside");
  await lockGame(setting.game, SEVEN_PLAN);
  await button(page, PUBLISH).click();
  await expect(told(page, LINEUP_CHANGED)).toBeVisible();
  expect(await storedPlaces(setting.game)).toBe(STORED);
  await cancelTo(page, () => openChange(page));
  await expectForm(page, `${SEVEN_FORM} / `);

  // If it's exactly the same lineup, there is nothing to refuse.
  const second = await closedGame(SEVEN);
  await openFormAs(page, second);
  await workOut(page, WORK_OUT);
  await lockGame(second.game, SEVEN_PLAN);
  const made = await version(second.game);
  await publish(page);
  expect(await version(second.game)).toBe(made);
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

test("LOCK-6 after a lost answer to 'Work it out again' the form stays, and trying again works", async ({ newPerson }) => {
  await Promise.all(
    [loseNextAnswer, loseNextForm].map(async (lose) => {
      const setting = await lockedGame();
      const page = await newPerson();
      await openFormAs(page, setting);
      await swap(page);
      await lose(page);
      await replacePlaces(page);
      await expect(connectionProblem(page)).toBeVisible();
      await expect(main(page), "nothing was published").not.toContainText("may have been published");
      await expectForm(page, `${SWAPPED} / Fern`);
      await replacePlaces(page);
      await expectForm(page, `${SEVEN_FORM} / Fern`);
      await expect(connectionProblem(page)).toHaveCount(0);
      expect(await storedPlaces(setting.game)).toBe(STORED);
    }),
  );
});

test("LOCK-10 QUAL-2 when the database can't be reached, what is in the form stays", async ({ page }, testInfo) => {
  const setting = await lockedGame();
  await putSession(page.context(), setting.juniper.session);
  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink) => {
      await openFormAs(page, setting, site);
      await swap(page);
      setLink("down");
      await replacePlaces(page);
      await expect(told(page, "We can't reach our database right now. Please try again in a minute.")).toBeVisible();
      await expectForm(page, `${SWAPPED} / Fern`);
      await button(page, PUBLISH).click();
      await expect(told(page, MAYBE_PUBLISHED)).toBeVisible();
      await expectForm(page, `${SWAPPED} / Fern`);
      setLink("up");
      await publish(page);
      expect(await storedPlaces(setting.game)).toBe(STORED_SWAPPED);
    },
    accountsSettings,
  );
});

test("LOCK-6 ACC-5 QUAL-3 the form only works for the captain it was opened for", async ({ page }) => {
  const setting = await lockedGame();
  const { juniper, marlowe, team, game } = setting;
  await openFormAs(page, setting);
  await swap(page);
  await page.context().clearCookies();
  for (const press of [PUBLISH, AGAIN]) {
    await (press === AGAIN ? replacePlaces(page) : button(page, press).click());
    await expect(told(page, "You're not signed in anymore.")).toBeVisible();
    await expectForm(page, `${SWAPPED} / Fern`);
  }
  await putSession(page.context(), marlowe.session);
  await button(page, PUBLISH).click();
  await expect(told(page, "Someone else has signed in since you opened this page")).toBeVisible();
  expect(await storedPlaces(game)).toBe(STORED);

  // After signing in again, it goes on.
  await putSession(page.context(), juniper.session);
  await publish(page);
  expect(await storedPlaces(game)).toBe(STORED_SWAPPED);
  await openAs(page, await newAccount("Kale"), gamePath(team, game.id));
  await says(page, GAME_UNAVAILABLE);
  await expect(button(page, CHANGE)).toHaveCount(0);
});

test("LOCK-6 LOCK-10 a page that was opened before answers closed gets the form once it is loaded again", async ({ page }) => {
  const setting = await closedGame({ ...SEVEN, Fern: COMING });
  await runAsOwner(`update public.games set answers_close_at = now() + interval '5 minutes' where id = '${setting.game.id}'`);
  await openAs(page, setting.juniper, gamePath(setting.team, setting.game.id));
  await expect(button(page, "Change game")).toBeVisible();
  await expect(button(page, CHANGE)).toHaveCount(0);
  await runAsOwner(`update public.games set answers_close_at = now() where id = '${setting.game.id}'`);
  await page.reload();
  await openChange(page);
  await workOut(page, WORK_OUT);
  await expect(main(page)).not.toContainText(STAYS);
  await publish(page);
  expect(await storedLineup(setting.game)).toBe("true 8 0");
});
