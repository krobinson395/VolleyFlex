// Requests that get no answer, or a slow one. See "Weak signal" in
// docs/design/pickup.md. The clock only moves when a test moves it.
import { expect, type Locator, type Page } from "@playwright/test";
import { connectionProblem, holdAnswers, openWithClock, press, withCutAnswer } from "./breaking";
import {
  addByHost,
  addPlayers,
  button,
  comeBack,
  createSession,
  expectFitsLargeText,
  expectScreenPasses,
  field,
  fillForm,
  getAsHost,
  heading,
  hostForm,
  hostPath,
  join,
  joinPath,
  main,
  saveEntry,
  settle,
  startAdding,
  startChanging,
  test,
  type Player,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

/** Just before and just after the message, and then the time limit. */
const TO_4_9_SECONDS = 4_900;
const TO_5_1_SECONDS = 200;
const TO_19_9_SECONDS = 14_800;
const TO_20_1_SECONDS = 200;

const START = "Start a pickup session";
const aster: Player = { name: "Aster", first: "Libero", second: "Middle", sub: true };
const marlowe: Player = { name: "Marlowe", first: "Setter", second: "Outside", sub: true };

const stillTrying = (page: Page) =>
  page.getByText("Still trying. Your signal may be weak.", { exact: true });
const upToDate = (page: Page) => page.getByText("Up to date", { exact: true });

const namesIn = async (session: Session): Promise<string[]> =>
  (await getAsHost(session)).players.map(({ name }: { name: string }) => name).sort();

/** The buttons that remove someone do nothing for their first half second. */
async function waitForSecondTap(page: Page, name: string) {
  await expect(button(page, name)).toHaveAttribute("aria-disabled", "true");
  await page.clock.runFor(1_000);
  await expect(button(page, name)).toHaveAttribute("aria-disabled", "false");
}

/** The choices in a form are still those of the player it is about. */
async function expectChoices(form: Locator, first: string, second: string) {
  await expect(form.getByLabel("First choice", { exact: true })).toHaveValue(first);
  await expect(form.getByLabel("Second choice", { exact: true })).toHaveValue(second);
}

interface Story {
  ids: string;
  send: string;
  /** What the button says while it waits. */
  waiting: string;
  path: (session: Session) => string;
  /** Who is there besides ten others. */
  before?: "Aster, on this device" | "Marlowe";
  /** Does everything up to pressing the button. */
  prepare?: (page: Page) => Promise<void>;
  /** Which request does the work. Joining takes two. */
  request?: number;
  /** Everything typed or chosen is still there. */
  isKept: (page: Page) => Promise<void>;
  isDone: (page: Page) => Promise<void>;
  /** Who is there afterwards, besides the others. */
  after: string[];
}

const stories: Story[] = [
  {
    ids: "PICK-2 PICK-8",
    send: "Join",
    waiting: "Joining…",
    path: joinPath,
    prepare: async (page) => {
      await fillForm(page, aster);
      await field(page, "I'm 18 or older").check();
    },
    request: 2,
    isKept: async (page) => {
      await expect(field(page, "Your name")).toHaveValue("Aster");
      await expectChoices(main(page), "libero", "middle");
      await expect(field(page, "I'm willing to be a sub")).toBeChecked();
      await expect(field(page, "I'm 18 or older")).toBeChecked();
    },
    isDone: (page) => expect(heading(page, "You're in")).toBeVisible(),
    after: ["Aster"],
  },
  {
    ids: "PICK-8",
    send: "Save changes",
    waiting: "Saving…",
    path: joinPath,
    before: "Aster, on this device",
    prepare: async (page) => {
      await button(page, "Change my entry").click();
      await field(page, "Your name").fill("Aster Two");
    },
    isKept: async (page) => {
      await expect(field(page, "Your name")).toHaveValue("Aster Two");
      await expectChoices(main(page), "libero", "middle");
    },
    isDone: async (page) => {
      await expect(heading(page, "You're in")).toBeVisible();
      await expect(main(page)).toContainText("Aster Two");
    },
    after: ["Aster Two"],
  },
  {
    ids: "PICK-8",
    send: "Yes, remove me",
    waiting: "Yes, remove me",
    path: joinPath,
    before: "Aster, on this device",
    prepare: async (page) => {
      await button(page, "Remove my entry").click();
      await waitForSecondTap(page, "Yes, remove me");
    },
    isKept: (page) => expect(heading(page, "Remove your entry?")).toBeVisible(),
    isDone: (page) => expect(heading(page, "Join this pickup session")).toBeVisible(),
    after: [],
  },
  {
    ids: "PICK-4",
    send: "Assign positions",
    waiting: "Assigning…",
    path: hostPath,
    prepare: async (page) => {
      await field(page, "Number of teams").selectOption("1");
    },
    isKept: (page) => expect(field(page, "Number of teams")).toHaveValue("1"),
    isDone: (page) => expect(heading(page, "Your lineup")).toBeVisible(),
    after: [],
  },
  {
    ids: "PICK-3",
    send: "Add player",
    waiting: "Adding…",
    path: hostPath,
    prepare: async (page) => {
      await startAdding(page, marlowe);
    },
    isKept: async (page) => {
      await expect(field(page, "Name")).toHaveValue("Marlowe");
      await expectChoices(hostForm(page, "add"), "setter", "outside");
      await expect(field(page, "Willing to be a sub")).toBeChecked();
      await expect(field(page, "They're 18 or older")).toBeChecked();
    },
    isDone: (page) => expect(page.getByText("Marlowe added.")).toBeVisible(),
    after: ["Marlowe"],
  },
  {
    ids: "PICK-3 PICK-8",
    send: "Save changes",
    waiting: "Saving…",
    path: hostPath,
    before: "Marlowe",
    prepare: async (page) => {
      await startChanging(page, 1);
      await field(page, "Name").fill("Marlowe Two");
    },
    isKept: async (page) => {
      await expect(field(page, "Name")).toHaveValue("Marlowe Two");
      await expectChoices(hostForm(page, "change"), "setter", "outside");
    },
    isDone: async (page) => {
      await expect(hostForm(page, "change")).toHaveCount(0);
      await expect(main(page)).toContainText("Marlowe Two");
    },
    after: ["Marlowe Two"],
  },
  {
    ids: "PICK-3 PICK-8",
    send: "Yes, remove",
    waiting: "Removing…",
    path: hostPath,
    before: "Marlowe",
    prepare: async (page) => {
      await startChanging(page, 1);
      await button(page, "Remove player").click();
      await waitForSecondTap(page, "Yes, remove");
    },
    isKept: (page) => expect(page.getByText("Remove Marlowe?")).toBeVisible(),
    isDone: (page) => expect(page.getByText("Marlowe removed.")).toBeVisible(),
    after: [],
  },
  {
    ids: "PICK-3",
    send: "Close to new players",
    waiting: "Closing…",
    path: hostPath,
    isKept: (page) => expect(main(page)).toContainText("Players can join with this link."),
    isDone: (page) => expect(button(page, "Open to new players")).toBeVisible(),
    after: [],
  },
];
const titleOf = ({ send, path }: Story) =>
  `"${send}" on the ${path === hostPath ? "host" : "join"} page`;

/** Opens the page of a story with the clock stopped, ready to press its button. */
async function getReady(page: Page, story: Story) {
  const session = await createSession();
  if (story.before === "Marlowe") {
    expect(await addByHost(session, "Marlowe", "setter", "outside", true)).toBeNull();
  } else if (story.before) {
    await join(page, session, aster);
  }
  await addPlayers(session, 10);
  await openWithClock(page, story.path(session), button(page, "Refresh"));
  await story.prepare?.(page);
  return session;
}

const others = Array.from({ length: 10 }, (_, index) => `Filler ${index + 1}`);

/** Presses a button that gets no answer, and waits until the site gives up. */
async function pressWithoutAnswer(
  page: Page,
  { send, waiting, request = 1 }: Pick<Story, "send" | "waiting" | "request">,
) {
  const [answer] = await holdAnswers(page, request);
  await press(page, send);
  await answer.isDone();
  await expect(button(page, waiting)).toHaveAttribute("aria-disabled", "true");

  // These are soft, so that a failure says whether the limit works without them.
  await page.clock.runFor(TO_4_9_SECONDS);
  await expect.soft(stillTrying(page)).toHaveCount(0);
  await page.clock.runFor(TO_5_1_SECONDS);
  await expect.soft(stillTrying(page)).toBeVisible();
  if (await stillTrying(page).isVisible()) await expectNear(page, waiting);

  await page.clock.runFor(TO_19_9_SECONDS);
  await expect(button(page, waiting)).toHaveAttribute("aria-disabled", "true");
  await expect(connectionProblem(page)).toHaveCount(0);
  await page.clock.runFor(TO_20_1_SECONDS);
  await expect(connectionProblem(page)).toBeVisible();
  await expect(stillTrying(page)).toHaveCount(0);
  if (send === "Assign positions") {
    // The teams may have been made, so tapping on can't reshuffle them right away.
    await expect(button(page, send)).toHaveAttribute("aria-disabled", "true");
    await page.clock.runFor(1000);
  }
  await expect(button(page, send)).toHaveAttribute("aria-disabled", "false");
  await expect(button(page, send)).toBeFocused();
  return answer;
}

/** Someone looking at the button on a phone can see the message too. */
async function expectNear(page: Page, name: string) {
  const [message, pressed] = await Promise.all([
    stillTrying(page).boundingBox(),
    button(page, name).boundingBox(),
  ]);
  const middle = (box: typeof message) => box!.y + box!.height / 2;
  expect.soft(Math.abs(middle(message) - middle(pressed)), "pixels apart").toBeLessThan(200);
}

// What happens to a request is the same at every size, so these run on the phone
// only. How the message looks is checked at both sizes, at the end.
test.describe("requests", () => {
  test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

  test(`PICK-1 QUAL-2 "${START}" gives up without an answer, and then works again`, async ({
    page,
  }) => {
    await openWithClock(page, "/", button(page, START));
    const answer = await pressWithoutAnswer(page, { send: START, waiting: START });

    // The answer would open the host page. It's too late for that.
    await answer.arrives();
    await settle(page);
    await expect(connectionProblem(page)).toBeVisible();
    await expect(page).toHaveURL("/");

    await press(page, START);
    await expect(heading(page, "Your pickup session")).toBeVisible();
  });

  for (const story of stories) {
    test(
      `${story.ids} QUAL-2 ${titleOf(story)} gives up without an answer, and then works again`,
      { tag: story.send === "Join" ? "@quick" : [] },
      async ({ page }) => {
        const session = await getReady(page, story);
        await pressWithoutAnswer(page, story);
        await story.isKept(page);

        // The first try did reach the server.
        expect(await namesIn(session)).toEqual([...others, ...story.after].sort());
        await press(page, story.send);
        await story.isDone(page);
        await expect(connectionProblem(page)).toHaveCount(0);
        expect(await namesIn(session)).toEqual([...others, ...story.after].sort());
      },
    );

    test(
      `${story.ids} ${titleOf(story)} doesn't wait for an update that hangs`,
      { tag: story.send === "Assign positions" ? "@quick" : [] },
      async ({ page }) => {
        const session = await getReady(page, story);
        const [update] = await holdAnswers(page, 1);
        await comeBack(page);
        await update.isDone();
        await saveEntry(session, "late", "Juniper");

        // The clock stands still, so nothing here can wait for the limit.
        await press(page, story.send);
        await story.isDone(page);
        const names = [...others, ...story.after, "Juniper"].sort();
        await expect(heading(page, `Players (${names.length})`)).toBeVisible();
        await expect(connectionProblem(page)).toHaveCount(0);
        expect(await namesIn(session)).toEqual(names);
      },
    );
  }

  for (const [name, path] of [
    ["host", hostPath],
    ["join", joinPath],
  ] as const) {
    test(`PICK-3 PICK-4 an update of the ${name} page that hangs only says so after Refresh`, async ({
      page,
    }) => {
      const session = await createSession();
      await addPlayers(session, 6);
      await openWithClock(page, path(session), heading(page, "Players (6)"));
      const [unasked, asked] = await holdAnswers(page, 1, 3);
      await comeBack(page);
      await unasked.isDone();
      await page.clock.runFor(TO_4_9_SECONDS + TO_5_1_SECONDS);
      await settle(page);
      await expect(stillTrying(page)).toHaveCount(0);
      await page.clock.runFor(TO_19_9_SECONDS + TO_20_1_SECONDS);
      await settle(page);
      await expect(connectionProblem(page)).toHaveCount(0);
      await expect(upToDate(page)).toHaveCount(0);

      // It doesn't stand in the way of the next one.
      await saveEntry(session, "late", "Juniper");
      await comeBack(page);
      await expect(heading(page, "Players (7)")).toBeVisible();

      await press(page, "Refresh");
      await asked.isDone();
      await page.clock.runFor(TO_4_9_SECONDS);
      await expect.soft(stillTrying(page)).toHaveCount(0);
      await page.clock.runFor(TO_5_1_SECONDS);
      await expect.soft(stillTrying(page)).toBeVisible();
      await page.clock.runFor(TO_19_9_SECONDS + TO_20_1_SECONDS);
      await expect(connectionProblem(page)).toBeVisible();
      await expect(stillTrying(page)).toHaveCount(0);
      await expect(upToDate(page)).toHaveCount(0);

      await press(page, "Refresh");
      await expect(upToDate(page)).toBeVisible();
      await expect(connectionProblem(page)).toHaveCount(0);
    });
  }

  test("PICK-4 Refresh is answered when it's pressed during an update that hangs", async ({ page }) => {
    const session = await createSession();
    await addPlayers(session, 6);
    await openWithClock(page, hostPath(session), heading(page, "Players (6)"));
    const [update] = await holdAnswers(page, 1);
    await comeBack(page);
    await update.isDone();
    await page.clock.runFor(10_000);
    await press(page, "Refresh");
    await page.clock.runFor(20_100);
    await expect(upToDate(page).or(connectionProblem(page))).toBeVisible();
  });

  test("PICK-2 joining works when both of its answers are slow", async ({ page }) => {
    const session = await getReady(page, stories[0]);
    const [first, second] = await holdAnswers(page, 1, 2);
    await press(page, "Join");
    for (const answer of [first, second]) {
      await answer.isDone();
      // The limit is for each request, and together they take longer.
      await page.clock.runFor(15_000);
      await expect.soft(stillTrying(page)).toBeVisible();
      await expect(connectionProblem(page)).toHaveCount(0);
      await answer.arrives();
    }
    await expect(heading(page, "You're in")).toBeVisible();
    await expect(stillTrying(page)).toHaveCount(0);
    await expect(connectionProblem(page)).toHaveCount(0);
    expect(await namesIn(session)).toEqual([...others, "Aster"].sort());
  });

  test("PICK-4 answers that arrive after the site gave up change nothing", async ({ page }) => {
    const session = await getReady(page, stories.find(({ waiting }) => waiting === "Assigning…")!);
    const lineup = await pressWithoutAnswer(page, {
      send: "Assign positions",
      waiting: "Assigning…",
    });
    await lineup.arrives();
    await settle(page);
    await expect(connectionProblem(page)).toBeVisible();
    await expect(heading(page, "Your lineup")).toHaveCount(0);

    // An update that was given up for a button knows less than the page does now.
    const [update] = await holdAnswers(page, 1);
    await comeBack(page);
    await update.isDone();
    await saveEntry(session, "late", "Juniper");
    await press(page, "Close to new players");
    await expect(heading(page, "Players (11)")).toBeVisible();
    await update.arrives();
    await settle(page);
    await expect(heading(page, "Players (11)")).toBeVisible();
    await expect(button(page, "Open to new players")).toBeVisible();
  });

  for (const stops of ["after its headers", "just before its end"] as const) {
    test(`PICK-1 PICK-4 an answer that stops ${stops} counts as no answer`, async ({
      page,
    }) => {
      const session = await createSession();
      await addPlayers(session, 6);
      for (const [path, send] of [
        [hostPath(session), "Assign positions"],
        ["/", START],
      ]) {
        const tab = await page.context().newPage();
        await openWithClock(tab, path, button(tab, send));
        await withCutAnswer(tab, stops, async (isCut) => {
          await press(tab, send);
          await isCut();
          await settle(tab);
          await tab.clock.runFor(19_900);
          await expect(connectionProblem(tab)).toHaveCount(0);
          await tab.clock.runFor(200);
          await expect(connectionProblem(tab)).toBeVisible();
          await expect(tab).toHaveURL(path);
          // "Assign positions" pauses for half a second.
          await tab.clock.runFor(1000);
          await press(tab, send);
          const done = path === "/" ? "Your pickup session" : "Your lineup";
          await expect(heading(tab, done)).toBeVisible();
        });
      }
    });
  }
});

for (const name of ["home", "host"] as const) {
  test(`QUAL-1 QUAL-2 "Still trying" fits and can be read on the ${name} page`, async ({ page }) => {
    const session = await createSession();
    await addPlayers(session, 6);
    const [path, send] =
      name === "home" ? ["/", START] : [hostPath(session), "Assign positions"];
    await openWithClock(page, path, button(page, send));
    const [answer] = await holdAnswers(page, 1);
    await press(page, send);
    await answer.isDone();
    await page.clock.runFor(TO_4_9_SECONDS + TO_5_1_SECONDS);
    await expect(stillTrying(page)).toBeVisible();
    // The accessibility checks need a clock that runs.
    await page.clock.resume();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectScreenPasses(page, colorScheme, `${name} page, still trying, ${colorScheme}`);
    }
    await expectFitsLargeText(page, `${name} page, still trying`);
    await expect(stillTrying(page)).toBeVisible();
  });
}
