// The form for a game and the question about cancelling one: mistakes, lost answers, and
// things that changed since the page was opened. See docs/design/schedule.md.
import { expect, type Page } from "@playwright/test";
import { newAccount } from "./accounts";
import { loseNextAnswer } from "./breaking";
import {
  addDays,
  askToCancel,
  clockIn,
  dayIn,
  expectFilled,
  expectGame,
  expectMistake,
  expectNoButtons,
  fillGame,
  gameField,
  gameForm,
  MAYBE_ADDED,
  moveTeam,
  newGamePath,
  openEach,
  openForm,
  PHOENIX,
  sendGame,
  storedGames,
  storedLocations,
  tabPath,
  toForm,
  type Game,
  type Setting,
} from "./games";
import { button, expectFieldError, expectFocusKept, main, runAsOwner, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { newTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const longestNotes = `One\n\n${"q".repeat(494)}🏐`;

const good = () => ({
  day: dayIn(9, PHOENIX),
  time: "19:00",
  location: "West gym",
  opponent: "",
  notes: longestNotes,
});
/** It is 3 hours earlier there than in Phoenix. That phone would be wrong about what has passed. */
const timezoneId = "Pacific/Honolulu";
/** Opens the form for a team in Phoenix. */
const startAdding = async (page: Page) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await moveTeam(juniper, team, PHOENIX);
  await openAs(page, juniper, newGamePath(team));
  const before = await storedGames(team);
  return {
    send: async (details: Parameters<typeof fillGame>[1]) => {
      await fillGame(page, details);
      await sendGame(page).click();
    },
    expectNothingSaved: async () =>
      expect(await storedGames(team), "nothing was saved").toBe(before),
  };
};

test("SCH-1 SCH-3 the form for adding a game says what is missing or too long, and keeps what was typed", async ({
  newPerson,
}) => {
  const page = await newPerson({ timezoneId });
  const { send, expectNothingSaved } = await startAdding(page);
  await send({ day: "", time: "", location: "" });
  await expectMistake(page, "day", "Choose a date.");
  await expectMistake(page, "time", "Choose a start time.");
  await expectMistake(page, "location", "Enter a location.");
  await expectFocusKept(page);
  const long = { location: "q".repeat(101), opponent: "q".repeat(41), notes: `${longestNotes}q` };
  await send({ ...good(), ...long });
  await expectMistake(page, "location", "Use at most 100 characters.");
  await expectMistake(page, "opponent", "Use at most 40 characters.");
  await expectMistake(page, "notes", "Use at most 500 characters.");
  for (const name of ["day", "time"] as const) {
    await expect(gameField(page, name)).not.toHaveAttribute("aria-invalid", "true");
  }
  await expectFilled(page, { ...good(), ...long });
  await send({ ...good(), location: " ... ", opponent: "?!" });
  await expectMistake(page, "location", "Enter a location.");
  await expectFieldError(gameField(page, "opponent"));
  await expectNothingSaved();
});

test("SCH-1 SCH-3 TEAM-6 the form for adding a game goes by the clock where the team is, and keeps what was typed", async ({
  newPerson,
}) => {
  const page = await newPerson({ timezoneId });
  const { send, expectNothingSaved } = await startAdding(page);
  const past = clockIn(PHOENIX, -5);
  await send({ ...good(), ...past });
  await expectMistake(page, "day", "This has already passed. Choose a time in the future.");
  await expectFilled(page, { ...good(), ...past });
  await send({ ...good(), day: addDays(dayIn(0, PHOENIX), 2 * 366 + 1) });
  await expectMistake(page, "day", "Choose a date within the next 2 years.");
  // Something other than a browser's own field for dates could send this.
  await gameField(page, "day").evaluate((input: HTMLInputElement) => (input.type = "text"));
  await send({ day: `${dayIn(0, PHOENIX).slice(0, 4)}-02-30` });
  await expectMistake(page, "day", "Choose a date.");
  await expectNothingSaved();

  await page.reload();
  const soon = { ...clockIn(PHOENIX, 90), location: "West gym" };
  await send(soon);
  await expectGame(page, soon, PHOENIX);
});

test("SCH-1 going back after adding a game never changes that game", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await openAs(page, juniper, tabPath(team, "Schedule"));
  await toForm(page, "Add a game").click();
  await fillGame(page, { day: dayIn(6), time: "19:00", location: "First gym" });
  await sendGame(page).click();
  await expect(toForm(page, "Add another game")).toBeVisible();
  await page.goBack();
  const add = toForm(page, "Add a game");
  await expect(add.or(gameForm(page))).toBeVisible();
  if (await add.isVisible()) await add.click();
  await fillGame(page, { day: dayIn(7), time: "19:00", location: "Second gym" });
  await sendGame(page).click();
  await expect(toForm(page, "Add another game")).toBeVisible();
  expect(await storedLocations(team)).toBe("First gym, Second gym");
});

test("SCH-1 SCH-3 SCH-4 when an answer gets lost, trying again is safe", async ({ page }) => {
  const lose = async (page: Page, send: ReturnType<typeof button>, message: string | RegExp = /./) => {
    await loseNextAnswer(page);
    await send.click();
    await expect(told(page, message)).toBeVisible();
  };
  const isCancelled = ({ id }: Game) =>
    runAsOwner(`select cancelled_at is not null from public.games where id = '${id}'`);
  const typed = { day: dayIn(9), time: "19:00", location: "New gym", notes: "Side door" };
  await openEach(page, [
    ...["New gym", "Newer gym"].map((location) => async ({ page, team }: Setting) => {
      await page.goto(newGamePath(team));
      await fillGame(page, typed);
      await lose(page, sendGame(page), MAYBE_ADDED);
      expect(await storedLocations(team), "it was added").toBe("New gym, Main gym");
      await expectFilled(page, typed);
      await fillGame(page, { location });
      await sendGame(page).click();
      await expect(toForm(page, "Add another game")).toBeVisible();
      await expectGame(page, { ...typed, location });
      expect(await storedLocations(team)).toBe(`${location}, Main gym`);
    }),
    async ({ page, team }) => {
      await openForm(page);
      await fillGame(page, typed);
      await lose(page, sendGame(page));
      await sendGame(page).click();
      await expect(gameForm(page)).toHaveCount(0);
      await expectGame(page, typed);
      expect(await storedLocations(team)).toBe("New gym");
    },
    async ({ page, game }) => {
      const yes = await askToCancel(page);
      await lose(page, yes);
      expect(await isCancelled(game)).toBe("t");
      await yes.click();
      await expect(main(page)).toContainText("Cancelled");
      await expectNoButtons(page);
    },
    // Giving up shows whether it had worked.
    async ({ page }) => {
      await lose(page, await askToCancel(page));
      await button(page, "Keep the game").click();
      await expect(main(page)).toContainText("Cancelled");
      await expectNoButtons(page);
    },
    async ({ page }) => {
      await openForm(page);
      await fillGame(page, typed);
      await lose(page, sendGame(page));
      await button(page, "Cancel").click();
      await expectGame(page, typed);
    },
  ]);
});
