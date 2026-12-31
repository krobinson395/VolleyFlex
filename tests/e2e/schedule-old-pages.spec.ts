// Saving a game or a team from a page that was opened before something else changed it, for
// example in another tab. See "Saving from an old page" in docs/design/schedule.md.
import { expect, type Locator, type Page } from "@playwright/test";
import { loseNextAnswer, loseNextForm } from "./breaking";
import {
  ADDED_AND_CHANGED,
  cancelGame,
  dayIn,
  DENVER,
  expectFilled,
  expectGame,
  expectMistake,
  expectNoButtons,
  fillGame,
  GAME_CHANGED,
  gameForm,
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
  type Details,
  type Setting,
} from "./games";
import { button, expectFieldError, field, main, runAsOwner, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, callAs, linkToTeam, managePath, sendTeam, teamForm } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const TEAM_CHANGED =
  'This team has changed since you opened it, so nothing was saved. Press "Cancel" to see how it is now.';

/** Opens the same page in another tab. */
async function openTab(page: Page) {
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  return tab;
}

/**
 * Presses "Cancel", and waits until the page shows how things are now. A page that was loaded
 * again takes a moment until its buttons work.
 */
async function cancelTo(page: Page, showsNow: () => Promise<unknown>) {
  await button(page, "Cancel").click();
  await expect(button(page, "Cancel")).toHaveCount(0);
  await showsNow();
  await page.waitForLoadState();
}

async function saveGame(page: Page, details: Partial<Details>) {
  await fillGame(page, details);
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
}

/** Presses a button, and loses the answer after the work is done, or the form on its way there. */
async function lose(send: Locator, what: "the answer" | "the form" = "the answer") {
  const page = send.page();
  await (what === "the answer" ? loseNextAnswer : loseNextForm)(page);
  await send.click();
  await expect(told(page, /We got no answer|Check your connection/)).toBeVisible();
  // It only goes away once there is a new answer, so this can tell them apart.
  await expect(send).toBeEnabled();
}

test("SCH-3 new notes in one tab don't undo a move in another", async ({ page }) => {
  await openEach(page, [
    async ({ page, team, game }) => {
      const other = await openTab(page);
      await openForm(page);
      await openForm(other);
      const moved = { ...game, day: dayIn(25), time: "18:15" };
      await saveGame(other, moved);
      await expectGame(other, moved);
      const before = await storedGames(team);

      await fillGame(page, { notes: "Side door" });
      // Pressing it again doesn't save it either.
      for (const times of ["once", "twice"]) {
        await sendGame(page).click();
        await expect(told(page, GAME_CHANGED), times).toBeVisible();
        await expectFilled(page, { day: game.day, notes: "Side door" });
        expect(await storedGames(team), times).toBe(before);
      }
      await cancelTo(page, () => expectGame(page, moved));
      await openForm(page);
      await expectFilled(page, { day: moved.day, time: moved.time, notes: "" });
      await saveGame(page, { notes: "Side door" });
      await expectGame(page, moved);
      await expect(main(page)).toContainText("Side door");
    },
  ]);
});

test("SCH-3 SCH-4 SCH-5 after a game can't be saved, 'Cancel' shows how it is now, also after a mistake", async ({
  page,
}) => {
  type Case = [
    meanwhile: (setting: Setting) => Promise<unknown>,
    message: string,
    showsNow: (page: Page, game: Setting["game"]) => Promise<unknown>,
    change?: Partial<Details>,
  ];
  const starts: Case = [({ game }) => startIn(-1, game), HAS_STARTED, expectNoButtons];
  const isCancelled: Case = [
    ({ juniper, game }) => cancelGame(juniper, game),
    WAS_CANCELLED,
    async (page) => {
      await expect(main(page)).toContainText("Cancelled");
      await expectNoButtons(page);
    },
  ];
  // Whatever it is that was changed.
  const changes = (change: Partial<Details>): Case => [
    ({ juniper, team, game }) => newGame(juniper, team, { ...game, ...change }),
    GAME_CHANGED,
    async (page, game) => {
      await expectGame(page, { ...game, ...change });
      if (change.notes) await expect(main(page)).toContainText(change.notes);
    },
    change,
  ];
  const cases: [Case, makesMistake: boolean][] = [
    [starts, false],
    [starts, true],
    [isCancelled, false],
    [isCancelled, true],
    [changes({ day: dayIn(25) }), true],
    [changes({ time: "18:15" }), false],
    [changes({ location: "Side gym" }), true],
    [changes({ opponent: "Crows" }), false],
    [changes({ notes: "Bring both shirts." }), true],
  ];
  await openEach(
    page,
    cases.map(([[meanwhile, message, showsNow, change], makesMistake]) => async (setting) => {
      const { page: one, team, game } = setting;
      await openForm(one);
      await fillGame(one, { location: "New gym", notes: "Side door" });
      await meanwhile(setting);
      const before = await storedGames(team);
      await sendGame(one).click();
      await expect(told(one, message)).toBeVisible();
      if (makesMistake) {
        await fillGame(one, { location: "" });
        await sendGame(one).click();
        await expectMistake(one, "location", "Enter a location.");
      }
      expect(await storedGames(team)).toBe(before);
      await cancelTo(one, () => showsNow(one, game));
      if (!change) return;
      const now = { ...game, ...change };
      await openForm(one);
      await expectFilled(one, { opponent: "", notes: "", ...now });
      await saveGame(one, { location: "Last gym" });
      await expectGame(one, { ...now, location: "Last gym" });
    }),
  );
});

test("SCH-3 changing a game works when nothing else changed it, or when it already is that way", async ({
  page,
}) => {
  await openEach(page, [
    // Twice from the same page, with everything filled in.
    async ({ page, game }) => {
      const full = { ...game, opponent: "Night Owls", notes: "Bring both shirts.\n\nSide door" };
      await openForm(page);
      await saveGame(page, full);
      await openForm(page);
      await expectFilled(page, full);
      await saveGame(page, { location: "Side gym" });
      await openForm(page);
      await saveGame(page, { opponent: "", time: "18:15" });
      await expectGame(page, { ...full, opponent: "", location: "Side gym", time: "18:15" });
    },
    async ({ page, juniper, team, game }) => {
      await openForm(page);
      const same = { ...game, day: dayIn(25), notes: "Side door" };
      await newGame(juniper, team, same);
      const before = await storedGames(team);
      await saveGame(page, same);
      await expectGame(page, same);
      expect(await storedGames(team)).toBe(before);
    },
    // Another time zone alone doesn't change the game, which keeps its clock time.
    async ({ page, juniper, team, game }) => {
      await openForm(page);
      await moveTeam(juniper, team, PHOENIX);
      await saveGame(page, { location: "Side gym" });
      await expectGame(page, { ...game, location: "Side gym" }, PHOENIX);
      await expect(main(page)).toContainText(/Phoenix/);
    },
  ]);
});

test("SCH-3 after a lost answer, something else can be saved, but never over a change from another tab", async ({
  page,
}) => {
  await openEach(page, [
    ...(["the answer", "the form"] as const).map((lost) => async ({ page, team, game }: Setting) => {
      await openForm(page);
      await fillGame(page, { location: "New gym" });
      await lose(sendGame(page));
      expect(await storedLocations(team), "it was saved").toBe("New gym");
      // Once more, and this time it may not even have arrived.
      await fillGame(page, { location: "Newer gym", notes: "Side door" });
      await lose(sendGame(page), lost);
      expect(await storedLocations(team)).toBe(lost === "the form" ? "New gym" : "Newer gym");
      await saveGame(page, { location: "Newest gym" });
      await expectGame(page, { ...game, location: "Newest gym" });
      expect(await storedLocations(team)).toBe("Newest gym");
    }),
    async ({ page, team, game }) => {
      await openForm(page);
      await fillGame(page, { location: "New gym" });
      await lose(sendGame(page));
      await saveGame(page, { location: "Newer gym", day: dayIn(25) });
      await expectGame(page, { ...game, location: "Newer gym", day: dayIn(25) });
      expect(await storedLocations(team)).toBe("Newer gym");
    },
    async ({ page, juniper, team, game }) => {
      await openForm(page);
      await fillGame(page, { location: "New gym" });
      await lose(sendGame(page));
      await newGame(juniper, team, { ...game, location: "New gym", notes: "Bring both shirts." });
      const before = await storedGames(team);
      for (const location of ["Newer gym", "Newer gym", "New gym"]) {
        await fillGame(page, { location });
        await sendGame(page).click();
        await expect(told(page, GAME_CHANGED)).toBeVisible();
        await expectFilled(page, { location });
        await expect(sendGame(page)).toBeEnabled();
        expect(await storedGames(team), location).toBe(before);
      }
      await cancelTo(page, () => expect(main(page)).toContainText("Bring both shirts."));
    },
  ]);
});

test("SCH-1 SCH-3 'Add game' again after a lost answer never undoes what another tab changed since", async ({
  page,
}) => {
  const typed = { day: dayIn(9), time: "19:00", location: "New gym", notes: "Side door" };
  const addAndLose = async ({ page, team }: Setting) => {
    await page.goto(newGamePath(team));
    await fillGame(page, typed);
    await lose(sendGame(page));
    await expect(told(page, MAYBE_ADDED)).toBeVisible();
    const id = await runAsOwner(
      `select id from public.games where team_id = '${team.id}' and location = 'New gym'`,
    );
    return { ...typed, id };
  };
  await openEach(page, [
    ...["New gym", "Newer gym"].map((location) => async (setting: Setting) => {
      const { page, juniper, team } = setting;
      const added = await addAndLose(setting);
      const changed = { ...added, time: "18:15", notes: "Bring both shirts." };
      await newGame(juniper, team, changed);
      const before = await storedGames(team);
      await fillGame(page, { location });
      for (const times of ["once", "twice"]) {
        await sendGame(page).click();
        await expect(told(page, ADDED_AND_CHANGED), times).toBeVisible();
        await expect(sendGame(page)).toBeEnabled();
        await expectFilled(page, { ...typed, location });
        expect(await storedGames(team), times).toBe(before);
      }
      const link = main(page).getByRole("link", { name: "team's games", exact: true });
      const [schedule] = await Promise.all([page.waitForEvent("popup"), link.click()]);
      await expect(schedule).toHaveURL(tabPath(team, "Schedule"));
      await expectFilled(page, { ...typed, location });
      // Nothing is left to change once the form says the same.
      await fillGame(page, changed);
      await sendGame(page).click();
      await expect(toForm(page, "Add another game")).toBeVisible();
      expect(await storedGames(team)).toBe(before);
    }),
    async (setting) => {
      const { page, juniper, team } = setting;
      await cancelGame(juniper, await addAndLose(setting));
      const before = await storedGames(team);
      await fillGame(page, { location: "Newer gym" });
      await sendGame(page).click();
      await expect(told(page, WAS_CANCELLED)).toBeVisible();
      expect(await storedGames(team)).toBe(before);
    },
    // Only this form changed it. Trying again once is in schedule-form.spec.ts.
    async (setting) => {
      const { page, team } = setting;
      await addAndLose(setting);
      await fillGame(page, { location: "Newer gym" });
      await lose(sendGame(page));
      expect(await storedLocations(team)).toBe("Newer gym, Main gym");
      await fillGame(page, { location: "Newest gym" });
      await sendGame(page).click();
      await expect(toForm(page, "Add another game")).toBeVisible();
      expect(await storedLocations(team)).toBe("Newest gym, Main gym");
    },
  ]);
});

const openTeam = async ({ page, team }: Setting) => {
  await page.goto(managePath(team.id));
  await openTeamForm(page);
};
const openTeamForm = async (page: Page) => {
  await button(page, "Change team").click();
  await expect(teamForm(page)).toBeVisible();
};
/** The name and time zone of a team, as stored. */
const storedTeam = async ({ juniper, team }: Setting) => {
  const { name, timeZone } = await callAs(juniper, "get_team", { p_team_id: team.id });
  return `${name}, ${timeZone}`;
};
const nameField = (page: Page) => field(page, "Team name");
const zoneField = (page: Page) => field(page, "Time zone");

test("TEAM-6 saving a team from an old page never undoes a newer name or time zone", async ({ page }) => {
  await openEach(page, [
    async (setting) => {
      const { page } = setting;
      await openTeam(setting);
      const other = await openTab(page);
      await openTeamForm(other);
      await zoneField(other).selectOption(PHOENIX);
      await sendTeam(other).click();
      await expect(teamForm(other)).toHaveCount(0);

      await nameField(page).fill("Night Owls");
      for (const times of ["once", "twice"]) {
        await sendTeam(page).click();
        await expect(told(page, TEAM_CHANGED), times).toBeVisible();
        await expect(nameField(page)).toHaveValue("Night Owls");
        expect(await storedTeam(setting), times).toBe(`Falcons, ${PHOENIX}`);
      }
      await cancelTo(page, () =>
        // Only the form shows the time zone, and it can still be the old one for a moment.
        expect(async () => {
          if (!(await teamForm(page).isVisible())) {
            await button(page, "Change team").click({ timeout: 1000 });
          }
          const zone = await zoneField(page).inputValue({ timeout: 1000 });
          if (zone !== PHOENIX) await button(page, "Cancel").click({ timeout: 1000 });
          expect(zone).toBe(PHOENIX);
        }).toPass({ timeout: 10_000 }),
      );
      await nameField(page).fill("Night Owls");
      await sendTeam(page).click();
      await expect(linkToTeam(page, "Night Owls")).toBeVisible();
      expect(await storedTeam(setting)).toBe(`Night Owls, ${PHOENIX}`);
    },
    // A mistake after the message doesn't change what "Cancel" does.
    async (setting) => {
      const { page, juniper, team } = setting;
      await openTeam(setting);
      await moveTeam(juniper, { ...team, name: "Herons" }, DENVER);
      await zoneField(page).selectOption(PHOENIX);
      await sendTeam(page).click();
      await expect(told(page, TEAM_CHANGED)).toBeVisible();
      await nameField(page).fill("");
      await sendTeam(page).click();
      await expectFieldError(nameField(page));
      expect(await storedTeam(setting)).toBe(`Herons, ${DENVER}`);
      await cancelTo(page, () => expect(linkToTeam(page, "Herons")).toBeVisible());
    },
  ]);
});

test("TEAM-6 after a lost answer, another name can be saved, but never over a change from another tab", async ({
  page,
}) => {
  await openEach(page, [
    async (setting) => {
      const { page } = setting;
      await openTeam(setting);
      await nameField(page).fill("Night Owls");
      await lose(sendTeam(page));
      expect(await storedTeam(setting), "it was saved").toBe(`Night Owls, ${DENVER}`);
      await nameField(page).fill("Herons");
      await zoneField(page).selectOption(PHOENIX);
      await sendTeam(page).click();
      await expect(teamForm(page)).toHaveCount(0);
      await expect(linkToTeam(page, "Herons")).toBeVisible();
      expect(await storedTeam(setting)).toBe(`Herons, ${PHOENIX}`);
    },
    async (setting) => {
      const { page, juniper, team } = setting;
      await openTeam(setting);
      await nameField(page).fill("Night Owls");
      await lose(sendTeam(page));
      await moveTeam(juniper, { ...team, name: "Night Owls" }, PHOENIX);
      await nameField(page).fill("Herons");
      for (const times of ["once", "twice"]) {
        await sendTeam(page).click();
        await expect(told(page, TEAM_CHANGED), times).toBeVisible();
        await expect(sendTeam(page)).toBeEnabled();
        expect(await storedTeam(setting), times).toBe(`Night Owls, ${PHOENIX}`);
      }
      await cancelTo(page, () => expect(linkToTeam(page, "Night Owls")).toBeVisible());
    },
  ]);
});

test("TEAM-6 changing a team works when its name and time zone are the same, or already the new ones", async ({
  page,
}) => {
  const save = async ({ page }: Setting) => {
    await nameField(page).fill("Night Owls");
    await zoneField(page).selectOption(PHOENIX);
    await sendTeam(page).click();
  };
  const isSaved = async (setting: Setting) => {
    await expect(teamForm(setting.page)).toHaveCount(0);
    await expect(linkToTeam(setting.page, "Night Owls")).toBeVisible();
    expect(await storedTeam(setting)).toBe(`Night Owls, ${PHOENIX}`);
  };
  await openEach(page, [
    // Only the players and the link have changed since.
    async (setting) => {
      const { juniper, team } = setting;
      await openTeam(setting);
      await addTeammates(team, 1);
      await callAs(juniper, "reset_invite", { p_team_id: team.id });
      await save(setting);
      await isSaved(setting);
    },
    async (setting) => {
      await openTeam(setting);
      await loseNextAnswer(setting.page);
      await save(setting);
      await expect(told(setting.page, /./)).toBeVisible();
      expect(await storedTeam(setting), "it was saved").toBe(`Night Owls, ${PHOENIX}`);
      await sendTeam(setting.page).click();
      await isSaved(setting);
    },
    async (setting) => {
      const { juniper, team } = setting;
      await openTeam(setting);
      await moveTeam(juniper, { ...team, name: "Night Owls" }, PHOENIX);
      await save(setting);
      await isSaved(setting);
    },
  ]);
});
