// Requests that get no answer, or a slow one. See "Weak signal" in
// docs/design/pickup.md. The clock only moves when a test moves it.
import { expect, type Locator, type Page } from "@playwright/test";
import { connectionProblem, holdAnswers, openWithClock, press } from "./breaking";
import {
  addPlayers,
  button,
  comeBack,
  createSession,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPath,
  joinPath,
  main,
  saveEntry,
  settle,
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

const aster: Player = { name: "Aster", first: "Libero", second: "Middle", sub: true };

const stillTrying = (page: Page) =>
  page.getByText("Still trying. Your signal may be weak.", { exact: true });
const upToDate = (page: Page) => page.getByText("Up to date", { exact: true });

const namesIn = async (session: Session): Promise<string[]> =>
  (await getAsHost(session)).players.map(({ name }: { name: string }) => name).sort();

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
  /** Does everything up to pressing the button. */
  prepare: (page: Page) => Promise<void>;
  /** Which request does the work. Joining takes two. */
  request?: number;
  /** Everything typed or chosen is still there. */
  isKept: (page: Page) => Promise<void>;
  isDone: (page: Page) => Promise<void>;
  /** Who is there afterwards, besides ten others. */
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
];
const titleOf = ({ send, path }: Story) =>
  `"${send}" on the ${path === hostPath ? "host" : "join"} page`;

/** Opens the page of a story with the clock stopped, ready to press its button. */
async function getReady(page: Page, story: Story) {
  const session = await createSession();
  await addPlayers(session, 10);
  await openWithClock(page, story.path(session), button(page, "Refresh"));
  await story.prepare(page);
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

for (const story of stories) {
  test(
    `${story.ids} QUAL-2 ${titleOf(story)} gives up without an answer, and then works again`,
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

}

test("PICK-3 PICK-4 an update of the host page that hangs only says so after Refresh", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 6);
  await openWithClock(page, hostPath(session), heading(page, "Players (6)"));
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
