// The form for a game and the question about cancelling one: mistakes, lost answers, and
// things that changed since the page was opened. See docs/design/schedule.md.
import { expect, type Page } from "@playwright/test";
import { newAccount, putSession, SOON } from "./accounts";
import { loseNextAnswer, withBreakableDatabase } from "./breaking";
import {
  addDays,
  addPastGames,
  askToCancel,
  cancelGame,
  clockIn,
  dayIn,
  expectFilled,
  expectGame,
  expectMistake,
  expectNoButtons,
  fillGame,
  GAME_UNAVAILABLE,
  gameField,
  gameForm,
  gamePath,
  HAS_STARTED,
  MAYBE_ADDED,
  moveTeam,
  newGame,
  newGamePath,
  openEach,
  openForm,
  PHOENIX,
  sendGame,
  startIn,
  storedGames,
  storedLocations,
  tabPath,
  toForm,
  WAS_CANCELLED,
  type Game,
  type Setting,
} from "./games";
import { button, expectFieldError, expectFocusKept, main, runAsOwner, test, told } from "./pickup";
import { accountsSettings, accountsSite } from "./sites";
import { deleteTeam, handOver, joinTeam, newTeam, openAs, runAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const TOO_MANY =
  "This team already has 50 games coming up, counting cancelled ones, and that's the most it can have.";
const FULL = "This team has 500 games, which is the most it can have.";

const longestNotes = `One\n\n${"q".repeat(494)}🏐`;

// It is 3 hours earlier than in Phoenix in one place, and 16 hours later in the other.
// Phones there would be wrong about what has passed.
for (const { form, timezoneId, gym } of [
  { form: "adding", timezoneId: "Pacific/Honolulu", gym: "West gym" },
  { form: "changing", timezoneId: "Asia/Tokyo", gym: "East gym" },
]) {
  const good = () => ({
    day: dayIn(9, PHOENIX),
    time: "19:00",
    location: gym,
    opponent: "",
    notes: longestNotes,
  });
  /** Opens the form for a team in Phoenix. */
  const start = async (page: Page) => {
    const juniper = await newAccount("Juniper");
    const team = await newTeam(juniper);
    await moveTeam(juniper, team, PHOENIX);
    if (form === "adding") {
      await openAs(page, juniper, newGamePath(team));
    } else {
      const game = await newGame(juniper, team, { location: gym });
      await openAs(page, juniper, gamePath(team, game.id));
      await openForm(page);
    }
    const before = await storedGames(team);
    return {
      juniper,
      team,
      send: async (details: Parameters<typeof fillGame>[1]) => {
        await fillGame(page, details);
        await sendGame(page).click();
      },
      expectNothingSaved: async () =>
        expect(await storedGames(team), "nothing was saved").toBe(before),
    };
  };

  test(`SCH-1 SCH-3 the form for ${form} a game says what is missing or too long, and keeps what was typed`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ timezoneId });
    const { send, expectNothingSaved } = await start(page);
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

  test(`SCH-1 SCH-3 TEAM-6 the form for ${form} a game goes by the clock where the team is, and keeps what was typed`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ timezoneId });
    const { juniper, team, send, expectNothingSaved } = await start(page);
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

    if (form === "adding") {
      await page.reload();
      const soon = { ...clockIn(PHOENIX, 90), location: gym };
      await send(soon);
      await expectGame(page, soon, PHOENIX);
      return;
    }
    await newGame(juniper, team, { ...clockIn(PHOENIX, 90), location: "West gym" });
    await page.reload();
    await openForm(page);
    await send({ ...clockIn(PHOENIX, 80), location: "First gym", notes: longestNotes });
    await expect(gameForm(page)).toHaveCount(0);
    expect(await storedLocations(team)).toBe("First gym, West gym");
    await expect(button(page, "Change game")).toBeEnabled();
    await openForm(page);
    await expectFilled(page, { notes: longestNotes });
  });
}

test("SCH-1 'Add another game' starts a week later, or without a date if that has passed too", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const details = { time: "20:15", location: "Main gym", opponent: "Crows", notes: "Side door" };
  const [coming, recent, old, cancelled] = await Promise.all(
    Array.from({ length: 4 }, () => newGame(juniper, team, { ...details, day: dayIn(5) })),
  );
  const three = await startIn(-3 * 24 * 60, recent);
  const nine = await startIn(-9 * 24 * 60, old);
  await cancelGame(juniper, cancelled);
  await openAs(page, juniper, newGamePath(team));
  const nothing = { location: "", opponent: "", notes: "" };
  await expectFilled(page, { ...nothing, day: "", time: "" });
  for (const [game, day] of [
    [coming, dayIn(12)],
    [three, addDays(three.day, 7)],
    [nine, ""],
  ] as const) {
    await page.goto(newGamePath(team, game.id));
    await expectFilled(page, { ...nothing, day, time: game.time, location: "Main gym" });
  }
  for (const wrong of [crypto.randomUUID(), "not-an-id"]) {
    await page.goto(newGamePath(team, wrong));
    await expectFilled(page, { ...nothing, day: "", time: "" });
  }
});

test("SCH-1 a team that has 50 games coming up is told so", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await runAs(
    juniper,
    `select public.save_game('${team.id}', gen_random_uuid(), current_date + 10 + n, '19:00', 'Gym ' || n, null, null)
     from generate_series(1, 49) n`,
  );
  await openAs(page, juniper, newGamePath(team));
  const typed = { day: dayIn(8), time: "19:00", location: "Extra gym", notes: "Side door" };
  await fillGame(page, typed);
  const other = await newGame(juniper, team);
  await sendGame(page).click();
  await expect(told(page, TOO_MANY)).toBeVisible();
  await expectFilled(page, typed);
  expect(await storedLocations(team)).not.toContain("Extra gym");
  await startIn(-1, other);
  await sendGame(page).click();
  await expectGame(page, typed);
});

test("SCH-1 SCH-3 a team that has 500 games in total is told so, and can still change one", async ({ page }) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await addPastGames(team, 498);
  await openAs(page, juniper, newGamePath(team));
  const typed = { day: dayIn(8), time: "19:00", location: "Extra gym", notes: "Side door" };
  await fillGame(page, typed);
  await newGame(juniper, team, { location: "Last gym", day: dayIn(9) });
  await sendGame(page).click();
  await expect(told(page, FULL)).toBeVisible();
  await expectFilled(page, typed);
  expect(await storedLocations(team)).toMatch(/Last gym, Main gym$/);

  await page.goto(gamePath(team, game.id));
  await openForm(page);
  await fillGame(page, { location: "New gym" });
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expectGame(page, { ...game, location: "New gym" });
  expect(await storedLocations(team)).toMatch(/Last gym, New gym$/);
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

test("SCH-2 SCH-3 SCH-4 SCH-5 a game that has started, was cancelled or has another captain by now doesn't change", async ({
  page,
}) => {
  const changing = async (page: Page) => {
    await openForm(page);
    await fillGame(page, { day: dayIn(30), location: "New gym" });
    return sendGame(page);
  };
  type Case = [
    ask: (page: Page) => Promise<ReturnType<typeof button>>,
    meanwhile: (setting: Setting) => Promise<unknown>,
    now: (page: Page) => Promise<void>,
  ];
  const begins = ({ game }: Setting) => startIn(-1, game);
  const isCancelled = ({ juniper, game }: Setting) => cancelGame(juniper, game);
  const isHandedOver = ({ juniper, team }: Setting) => handOver(juniper, team, "Marlowe");
  const isDeleted = ({ juniper, team }: Setting) => deleteTeam(juniper, team);
  const says = (text: string) => (page: Page) => expect(main(page)).toContainText(text);
  const cases: Case[] = [
    [changing, begins, says(HAS_STARTED)],
    [changing, isCancelled, says(WAS_CANCELLED)],
    [changing, isHandedOver, expectNoButtons],
    [changing, isDeleted, says(GAME_UNAVAILABLE)],
    [askToCancel, begins, expectNoButtons],
    [askToCancel, isCancelled, says("Cancelled")],
    [askToCancel, isHandedOver, expectNoButtons],
    [askToCancel, isDeleted, says(GAME_UNAVAILABLE)],
  ];
  await openEach(
    page,
    cases.map(([ask, meanwhile, now]) => async (setting) => {
      const { page: one, team } = setting;
      const yes = await ask(one);
      await meanwhile(setting);
      const before = await storedGames(team);
      await yes.click();
      await expect(button(one, "Yes, cancel it")).toHaveCount(0);
      await now(one);
      await expectFocusKept(one);
      expect(await storedGames(team)).toBe(before);
      await one.reload();
      await expect(main(one)).toBeVisible();
      await expectNoButtons(one);
    }),
  );
});

test("SCH-1 TEAM-2 someone who isn't the captain anymore can't add a game", async ({ page }) => {
  await openEach(page, [
    async ({ page, juniper, team }) => {
      await page.goto(newGamePath(team));
      await fillGame(page, { day: dayIn(9), time: "19:00", location: "New gym" });
      await handOver(juniper, team, "Marlowe");
      await sendGame(page).click();
      await expect(gameForm(page)).toHaveCount(0);
      expect(await storedLocations(team)).toBe("Main gym");
    },
  ]);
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

test("SCH-1 SCH-3 SCH-4 QUAL-3 the form and the question do nothing for someone who signed in after they were opened", async ({
  context,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const game = await newGame(juniper, team);
  await putSession(context, juniper.session);
  const [adding, changing, cancelling] = await Promise.all(
    [newGamePath(team), gamePath(team, game.id), gamePath(team, game.id)].map(async (path) => {
      const page = await context.newPage();
      await page.goto(path);
      return page;
    }),
  );
  await openForm(changing);
  const typed = { day: dayIn(9), time: "19:00", location: "New gym" };
  for (const page of [adding, changing]) await fillGame(page, typed);
  const buttons = [sendGame(adding), sendGame(changing), await askToCancel(cancelling)];
  // The database would let Marlowe do all of it now.
  await handOver(juniper, team, "Marlowe");
  const before = await storedGames(team);

  for (const { someoneElse, message } of [
    { someoneElse: null, message: "You're not signed in anymore." },
    { someoneElse: marlowe, message: "Someone else has signed in since you opened this page" },
  ]) {
    await context.clearCookies({ name: /^sb-/ });
    if (someoneElse) await putSession(context, someoneElse.session);
    await Promise.all(
      buttons.map(async (one) => {
        await one.click();
        await expect(told(one.page(), message)).toBeVisible();
      }),
    );
    for (const page of [adding, changing]) await expectFilled(page, typed);
    expect(await storedGames(team)).toBe(before);
  }
});

test("SCH-1 SCH-2 when Supabase doesn't answer, the page of a game and its forms soon say so", async ({
  page,
}, testInfo) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team, { location: "Secret gym" });
  const unreachable = "We can't reach our database";
  const log = await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink) => {
      await putSession(page.context(), juniper.session);
      const [adding, changing, cancelling] = await Promise.all(
        [newGamePath(team), gamePath(team, game.id), gamePath(team, game.id)].map(async (path) => {
          const one = await page.context().newPage();
          await one.goto(site + path);
          return one;
        }),
      );
      await openForm(changing);
      const typed = { day: dayIn(9), time: "19:00", location: "Secret hall" };
      for (const one of [adding, changing]) await fillGame(one, typed);
      const buttons = [sendGame(adding), sendGame(changing), await askToCancel(cancelling)];
      await expect(buttons[2]).toBeEnabled();

      setLink("never answers");
      await Promise.all([
        ...buttons.map(async (one) => {
          await one.click();
          // Only for a new game does it matter that it may have worked.
          const message = one.page() === adding ? MAYBE_ADDED : unreachable;
          await expect(told(one.page(), message)).toBeVisible(SOON);
        }),
        ...[gamePath(team, game.id), newGamePath(team)].map(async (path) => {
          const one = await page.context().newPage();
          await one.goto(site + path, SOON);
          await expect(main(one)).toContainText(unreachable);
          await expect(main(one)).not.toContainText(GAME_UNAVAILABLE);
        }),
      ]);
      await expectFilled(adding, typed);
      setLink("up");
      await sendGame(adding).click();
      await expectGame(adding, typed);
      expect(await storedLocations(team)).toBe("Secret hall, Secret gym");
    },
    accountsSettings,
  );
  expect(log).not.toMatch(/Secret|Falcons|Juniper/);
});
