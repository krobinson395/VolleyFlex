// The finer points of "Host tools" in docs/design/pickup.md: when the form for
// adding is done with someone, what a full or closed session does to open forms,
// and how a player hears that they were removed.
import { expect, type Locator, type Page } from "@playwright/test";
import { connectionProblem, holdReplies, openWithClock, press, withBreakableDatabase } from "./breaking";
import {
  addByHost,
  addPlayers,
  ageSession,
  button,
  callDatabase,
  comeBack,
  countSent,
  createSession,
  field,
  fillForm,
  fillHostForm,
  getAsHost,
  heading,
  hostForm,
  hostList,
  hostPath,
  join,
  joinPath,
  main,
  removeByHost,
  runAsOwner,
  saveEntry,
  setOpen,
  settle,
  startAdding,
  startChanging,
  test,
  told,
  type Player,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const FILL = "Fill (any position)";
const marlowe: Player = { name: "Marlowe", first: "Setter", second: "Outside", sub: true };
const REMOVED = "Your entry has been removed. If that's a mistake, ask the host.";
const added = (page: Page) => page.getByText(/ added\.$/);

const namesIn = async (session: Session): Promise<string[]> =>
  (await getAsHost(session)).players.map(({ name }: { name: string }) => name);

/** Loses the reply to the next form a page sends, after the work is done. */
async function loseNextReply(page: Page, path: string) {
  let isLost = false;
  await page.route("**" + path, async (route) => {
    if (route.request().method() !== "POST" || isLost) return route.fallback();
    isLost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

test("PICK-3 what is typed while someone is being added is for the next person", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  const nextReply = await holdReplies(page, hostPath(session));
  await press(page, "Add player");
  await expect(button(page, "Adding…")).toBeVisible();
  await field(page, "Name").fill("Nettle");
  await nextReply("arrives");
  await expect(added(page)).toHaveText("Marlowe added.");
  await expect(field(page, "Name")).toHaveValue("Nettle");
  await expect(field(page, "Name")).toBeFocused();
  await expect(field(page, "First choice")).toHaveValue("setter");

  // The tick was about Marlowe.
  await expect(field(page, "They're 18 or older")).not.toBeChecked();
  await field(page, "They're 18 or older").check();
  await press(page, "Add player");
  await nextReply("arrives");
  await expect(added(page)).toHaveText("Nettle added.");
  await expect(field(page, "Name")).toHaveValue("");
  expect(await namesIn(session)).toEqual(["Marlowe", "Nettle"]);
});

for (const isTyping of [false, true]) {
  test(`PICK-3 a player whose reply was lost is found when the page updates (${isTyping ? "already typing the next" : "nothing typed since"})`, async ({
    page,
  }) => {
    const session = await createSession();
    await page.goto(hostPath(session));
    await startAdding(page, marlowe);
    await loseNextReply(page, hostPath(session));
    await button(page, "Add player").click();
    await expect(connectionProblem(page)).toBeVisible();
    if (isTyping) await field(page, "Name").fill("Nettle");
    await field(page, "First choice").focus();

    await comeBack(page);
    await expect(added(page)).toHaveText("Marlowe added.");
    await expect(connectionProblem(page)).toHaveCount(0);
    await expect(field(page, "Name")).toHaveValue(isTyping ? "Nettle" : "");
    await expect(field(page, "They're 18 or older")).not.toBeChecked();
    if (isTyping) await expect(field(page, "First choice")).toBeFocused();
    else await expect(field(page, "Name")).toBeFocused();

    await fillHostForm(hostForm(page, "add"), { name: "Nettle", first: FILL });
    await field(page, "They're 18 or older").check();
    await button(page, "Add player").click();
    await expect(added(page)).toHaveText("Nettle added.");
    expect(await namesIn(session)).toEqual(["Marlowe", "Nettle"]);
  });
}

test("PICK-3 a refused correction after a lost reply isn't thrown away", async ({ page }) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await loseNextReply(page, hostPath(session));
  await button(page, "Add player").click();
  await expect(connectionProblem(page)).toBeVisible();
  await field(page, "Name").fill("q".repeat(41));
  await button(page, "Add player").click();
  await expect(field(page, "Name")).toHaveAttribute("aria-invalid", "true");
  await comeBack(page);
  await expect(added(page)).toHaveText("Marlowe added.");
  await expect(field(page, "Name")).toHaveValue("q".repeat(41));
});

test("QUAL-2 adding someone doesn't take focus from another form", async ({ page }) => {
  const session = await createSession();
  await addByHost(session, "Nettle");
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await startChanging(page, 1);
  const nextReply = await holdReplies(page, hostPath(session));
  await press(page, "Add player");
  await expect(button(page, "Adding…")).toBeVisible();
  const otherName = hostForm(page, "change").getByLabel("Name", { exact: true });
  await otherName.fill("Nettle B");
  await nextReply("arrives");
  await expect(added(page)).toHaveText("Marlowe added.");
  await settle(page);
  await expect(otherName).toBeFocused();
  await expect(otherName).toHaveValue("Nettle B");
});

test("PICK-6 after adding player 42 the form goes, and focus moves to why", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 41);
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await press(page, "Add player");
  await expect(added(page)).toHaveText("Marlowe added.");
  await expect(hostForm(page, "add")).toHaveCount(0);
  await expect(button(page, "Add a player")).toHaveCount(0);
  await expect(page.getByText("This session is full.")).toHaveCount(1);
  await expect(page.locator(":focus")).toHaveText(/^Marlowe added\.\s*This session is full\.$/);

  // The news is old once there is a place again.
  await removeByHost(session, "Filler 1");
  await comeBack(page);
  await expect(button(page, "Add a player")).toBeVisible();
  await expect(added(page)).toHaveCount(0);
});

test("PICK-6 a form for adding someone says when others take the last place, until one is free", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 41);
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await addPlayers(session, 42);
  await comeBack(page);
  await expect(told(page, "This session is full.")).toBeVisible();
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await removeByHost(session, "Filler 1");
  await comeBack(page);
  await expect(heading(page, "Players (41)")).toBeVisible();
  await expect(told(page, /\w/)).toHaveCount(0);
  await expect(field(page, "Name")).toHaveValue("Marlowe");
});

test("PICK-9 mistakes in the host's form are about someone else", async ({ page }) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await button(page, "Add a player").click();
  await button(page, "Add player").click();
  const form = hostForm(page, "add");
  await expect(form.getByText("Enter a name.")).toBeVisible();
  await expect(form.getByText("Tick this box to confirm they're 18 or older.")).toBeVisible();
  await expect(form).not.toContainText(/\byour?\b(?! add)/i);
});

const LEAVING: [string, string, (page: Page) => Promise<unknown>][] = [
  ["adding someone", "Cancel", (page) => startAdding(page, marlowe)],
  ["changing someone", "Cancel", (page) => startChanging(page, 1)],
  [
    "the question before removing someone",
    "Keep player",
    async (page) => {
      await startChanging(page, 1);
      await button(page, "Remove player").click();
    },
  ],
];
for (const [what, leave, open] of LEAVING) {
  test(`PICK-6 leaving ${what} after the 7 days shows that the session isn't available`, async ({
    page,
  }) => {
    const session = await createSession();
    await addByHost(session, "Nettle");
    await page.goto(hostPath(session));
    await open(page);
    await ageSession(session, 7 * 24);
    await comeBack(page);
    await expect(told(page, "This session isn't available")).toBeVisible();
    await button(page, leave).click();
    await expect(heading(page, "This session isn't available")).toBeVisible();
    await expect(heading(page, "Your pickup session")).toHaveCount(0);
  });
}

test("PICK-6 once one form says that the session has closed, they all do", async ({ page }) => {
  const session = await createSession();
  await addByHost(session, "Nettle");
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await startChanging(page, 1);
  await ageSession(session, 7 * 24);
  await button(page, "Save changes").click();
  await expect(told(page, "This session isn't available")).toHaveCount(2);
  await expect(hostForm(page, "add").getByLabel("Name", { exact: true })).toHaveValue("Marlowe");
});

test("PICK-3 when a player goes while the host is asked about removing them, the page says so", async ({
  page,
}) => {
  const session = await createSession();
  await addByHost(session, "Marlowe");
  await addByHost(session, "Nettle");
  await page.goto(hostPath(session));
  await startChanging(page, 1);
  await field(page, "Name").fill("Typed");
  await button(page, "Remove player").click();
  await button(page, "Keep player").focus();
  await removeByHost(session, "Marlowe");
  await comeBack(page);
  await expect(page.getByText("Marlowe isn't in this session anymore.")).toBeVisible();
  await expect(button(page, "Yes, remove")).toHaveCount(0);
  await expect(field(page, "Name")).toHaveValue("Typed");
  await expect(button(page, "Remove player")).toHaveCount(0);
  await expect(page.locator(":focus")).toHaveText("Marlowe isn't in this session anymore.");
  await button(page, "Cancel").click();
  await expect(hostList(page)).toHaveCount(1);
  await expect(heading(page, "Players (1)")).toBeFocused();
});

test("PICK-8 being told about a removal lasts until the player joins again", async ({ page }) => {
  const session = await createSession();
  await join(page, session, marlowe);
  await removeByHost(session, "Marlowe");
  await comeBack(page);
  const message = page.getByText(REMOVED);
  await expect(message).toHaveCount(1);
  const top = async (target: ReturnType<typeof heading>) => (await target.boundingBox())!.y;
  expect(await top(message)).toBeGreaterThan(await top(heading(page, "Join this pickup session")));
  expect(await top(message)).toBeLessThan(await top(field(page, "Your name")));

  // Through other news about the session, which keeps its own place.
  await setOpen(session, false);
  await comeBack(page);
  await expect(heading(page, "This session is closed to new players")).toBeVisible();
  await expect(message).toHaveCount(1);
  await setOpen(session, true);
  await saveEntry(session, "other", "Bramble");
  await comeBack(page);
  await expect(main(page)).toContainText("Bramble");
  await expect(message).toHaveCount(1);
  await button(page, "Join").click();
  await expect(field(page, "Your name")).toHaveAttribute("aria-invalid", "true");
  await expect(message).toHaveCount(1);

  await fillForm(page, marlowe);
  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
  await expect(message).toHaveCount(0);
});

test("PICK-8 a player who removed their own entry isn't told so, even if the reply was lost", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, marlowe);
  await button(page, "Remove my entry").click();
  await loseNextReply(page, joinPath(session));
  await button(page, "Yes, remove me").click();
  await expect(connectionProblem(page)).toBeVisible();
  await comeBack(page);
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  await expect(page.getByText("Your entry has been removed.")).toHaveCount(0);
});

/** Makes the next form that a page sends fail before it reaches the site. */
const failNextForm = (page: Page, path: string) =>
  page.route("**" + path, (route) => route.abort("connectionreset"), { times: 1 });

/** Presses at 0, 400 and 800 ms. Each one is too soon, because it starts the half second again. */
async function pressTooSoon(page: Page, press: () => Promise<unknown>) {
  await press();
  for (let presses = 1; presses < 3; presses += 1) {
    await page.clock.runFor(400);
    await press();
  }
  await settle(page);
}
/** Half a second after the last press, and not later or earlier. */
async function expectReadyAgain(page: Page, target: Locator) {
  await page.clock.runFor(450);
  await settle(page);
  await expect.soft(target, "shortly before half a second").toHaveAttribute("aria-disabled", "true");
  await page.clock.runFor(100);
  await expect(target, "shortly after half a second").not.toHaveAttribute("aria-disabled", "true");
}

test("PICK-3 a double tap can't remove a player before the host has seen the question", async ({
  page,
}) => {
  const session = await createSession();
  await addByHost(session, "Marlowe", "setter", "outside", true);
  await openWithClock(page, hostPath(session), button(page, "Change"));
  await startChanging(page, 1);
  await button(page, "Remove player").click();
  const yes = button(page, "Yes, remove");
  // Playwright normally waits until a button can be used.
  await pressTooSoon(page, () => yes.click({ force: true, timeout: 2000 }));
  expect(await namesIn(session)).toEqual(["Marlowe"]);
  const question = page.locator("form").filter({ has: yes });
  await expect(question).toContainText("Remove Marlowe?");
  await expect(question).toContainText("Setter, then Outside");

  await expectReadyAgain(page, yes);
  await yes.click();
  await expect(page.getByText("Marlowe removed.")).toBeVisible();
  expect(await namesIn(session)).toEqual([]);
  // It is old news as soon as the host does something else.
  await button(page, "Add a player").click();
  await expect(page.getByText("Marlowe removed.")).toHaveCount(0);
});

test("PICK-8 a double tap can't remove a player's own entry", async ({ page }) => {
  const session = await createSession();
  await join(page, session, marlowe);
  await openWithClock(page, joinPath(session), button(page, "Remove my entry"));
  await button(page, "Remove my entry").click();
  const yes = button(page, "Yes, remove me");
  await pressTooSoon(page, () => yes.click({ force: true, timeout: 2000 }));
  expect(await namesIn(session)).toEqual(["Marlowe"]);
  await expectReadyAgain(page, yes);
  await yes.click();
  await expect(heading(page, "Join this pickup session")).toBeVisible();
});

test("PICK-3 closing to new players that worked after all doesn't ask to try again", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await loseNextReply(page, hostPath(session));
  await button(page, "Close to new players").click();
  await expect(connectionProblem(page)).toBeVisible();
  await comeBack(page);
  await expect(button(page, "Open to new players")).toBeVisible();
  await expect(connectionProblem(page)).toHaveCount(0);
});

test("PICK-3 closing to new players that didn't work still says so after an update", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await failNextForm(page, hostPath(session));
  await button(page, "Close to new players").click();
  await expect(connectionProblem(page)).toBeVisible();
  await addByHost(session, "Nettle");
  await comeBack(page);
  await expect(heading(page, "Players (1)")).toBeVisible();
  await expect(connectionProblem(page)).toBeVisible();
  await expect(button(page, "Close to new players")).toBeVisible();
});

test("PICK-6 closing to new players after the 7 days keeps the forms that are open", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await ageSession(session, 7 * 24);
  await button(page, "Close to new players").click();
  // Beside the button, and in the form.
  await expect(told(page, "This session isn't available")).toHaveCount(2);
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await button(page, "Cancel").click();
  await expect(heading(page, "This session isn't available")).toBeVisible();
});

const entryOf = async (session: Session) => {
  const { name, firstChoice, secondChoice, willingToSub } = (await getAsHost(session)).players[0];
  return [name, firstChoice, secondChoice, willingToSub];
};
test("PICK-8 when the host and a player change different things, both changes are kept", async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, player] = await Promise.all([newPerson(), newPerson()]);
  await join(player, session, marlowe);
  await host.goto(hostPath(session));

  await startChanging(host, 1);
  await field(host, "Name").fill("Marlowe B");
  await button(player, "Change my entry").click();
  await field(player, "First choice").selectOption("libero");
  await button(player, "Save changes").click();
  await expect(heading(player, "You're in")).toBeVisible();
  await button(host, "Save changes").click();
  await expect(hostList(host)).toContainText("Marlowe B");
  expect(await entryOf(session)).toEqual(["Marlowe B", "libero", "outside", true]);

  // And the other way around, where an update doesn't change what the form showed.
  await comeBack(player);
  await expect(main(player)).toContainText("Marlowe B");
  await button(player, "Change my entry").click();
  await field(player, "I'm willing to be a sub").uncheck();
  await startChanging(host, 1);
  await fillHostForm(hostForm(host, "change"), {
    name: "Marlowe C",
    first: "Middle",
    second: FILL,
    sub: true,
  });
  await button(host, "Save changes").click();
  await expect(hostList(host)).toContainText("Marlowe C");
  await comeBack(player);
  await expect(main(player).getByRole("list").last()).toContainText("Marlowe C");
  await button(player, "Save changes").click();
  await expect(heading(player, "You're in")).toBeVisible();
  expect(await entryOf(session)).toEqual(["Marlowe C", "middle", "fill", false]);
});

test("PICK-8 changing a name back after a lost reply really changes it back", async ({ page }) => {
  const session = await createSession();
  await addByHost(session, "Marlowe");
  await page.goto(hostPath(session));
  await startChanging(page, 1);
  await field(page, "Name").fill("Marlow");
  await loseNextReply(page, hostPath(session));
  await button(page, "Save changes").click();
  await expect(connectionProblem(page)).toBeVisible();
  expect(await namesIn(session)).toEqual(["Marlow"]);
  await field(page, "Name").fill("Marlowe");
  await button(page, "Save changes").click();
  await expect(hostForm(page, "change")).toHaveCount(0);
  expect(await namesIn(session)).toEqual(["Marlowe"]);
});

test("PICK-3 a correction typed while a change is being saved stays, and can be saved", async ({
  page,
}) => {
  const session = await createSession();
  await addByHost(session, "Marlowe");
  await page.goto(hostPath(session));
  await startChanging(page, 1);
  await field(page, "Name").fill("Marlow");
  const nextReply = await holdReplies(page, hostPath(session));
  await press(page, "Save changes");
  await expect(button(page, "Saving…")).toBeVisible();
  // Back to what the form showed at first, which is a change by now.
  await field(page, "Name").fill("Marlowe");
  await nextReply("arrives");
  await expect(button(page, "Save changes")).toBeVisible();
  expect(await namesIn(session)).toEqual(["Marlow"]);
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await expect(field(page, "Name")).toBeFocused();
  await press(page, "Save changes");
  await nextReply("arrives");
  await expect(hostForm(page, "change")).toHaveCount(0);
  expect(await namesIn(session)).toEqual(["Marlowe"]);
});

/** Presses "Add player" for someone else than the tick was for. Nobody is added. */
async function expectNewTick(page: Page, session: Session) {
  const names = await namesIn(session);
  await button(page, "Add player").click();
  await expect(page.getByText("Tick this box to confirm they're 18 or older.")).toBeVisible();
  await expect(field(page, "They're 18 or older")).not.toBeChecked();
  await expect(field(page, "They're 18 or older")).toBeFocused();
  await expect(connectionProblem(page)).toHaveCount(0);
  expect(await namesIn(session)).toEqual(names);
  await field(page, "They're 18 or older").check();
}

test("PICK-3 PICK-9 a different name typed while an answer is lost needs a new tick", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  // The first form is saved, but its reply never comes.
  let replies = 0;
  let lose = () => {};
  await page.route("**" + hostPath(session), async (route) => {
    if (route.request().method() !== "POST" || replies++ > 0) return route.fallback();
    await route.fetch();
    await new Promise<void>((resolve) => (lose = resolve));
    await route.abort("connectionreset");
  });
  await press(page, "Add player");
  await expect.poll(() => namesIn(session)).toEqual(["Marlowe"]);
  await field(page, "Name").fill("Nettle");
  lose();
  await expect(connectionProblem(page)).toBeVisible();
  const sent = countSent(page);
  await expectNewTick(page, session);
  expect(sent.count).toBe(0);
  await button(page, "Add player").click();
  await expect(added(page)).toHaveText("Nettle added.");
  expect(await namesIn(session)).toEqual(["Marlowe", "Nettle"]);
});

test("PICK-9 a mistake keeps the tick, but not for someone else than a lost try was for", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  const tick = field(page, "They're 18 or older");
  // Nobody can have been added yet, so the name is only corrected.
  await startAdding(page, { ...marlowe, name: "?" });
  await button(page, "Add player").click();
  await expect(field(page, "Name")).toHaveAttribute("aria-invalid", "true");
  await field(page, "Name").fill("Marlowe");
  await expect(tick).toBeChecked();
  await loseNextReply(page, hostPath(session));
  await button(page, "Add player").click();
  await expect(connectionProblem(page)).toBeVisible();

  await field(page, "Second choice").selectOption("");
  await button(page, "Add player").click();
  await expect(field(page, "Second choice")).toHaveAttribute("aria-invalid", "true");
  await expect(tick).toBeChecked();
  await field(page, "Second choice").selectOption("libero");
  await field(page, "Name").fill("Nettle");
  await expectNewTick(page, session);
  await button(page, "Add player").click();
  await expect(added(page)).toHaveText("Nettle added.");
  expect(await namesIn(session)).toEqual(["Marlowe", "Nettle"]);
});

test("PICK-9 a different name needs a new tick when the database didn't answer", async ({
  page,
}, testInfo) => {
  const session = await createSession();
  await withBreakableDatabase(page, testInfo.parallelIndex, async (site, setLink) => {
    await page.goto(site + hostPath(session));
    await startAdding(page, marlowe);
    setLink("down");
    await button(page, "Add player").click();
    await expect(page.getByText("We can't reach our database")).toBeVisible();
    await expect(field(page, "They're 18 or older")).toBeChecked();
    setLink("up");
    await field(page, "Name").fill("Nettle");
    await expectNewTick(page, session);
    await button(page, "Add player").click();
    await expect(added(page)).toHaveText("Nettle added.");
    expect(await namesIn(session)).toEqual(["Nettle"]);
  });
});

test("PICK-9 a different name needs a new tick when the player just added is already gone", async ({
  page,
}, testInfo) => {
  const session = await createSession();
  await withBreakableDatabase(page, testInfo.parallelIndex, async (site, _setLink, _address, beforeCalls) => {
    await page.goto(site + hostPath(session));
    await startAdding(page, marlowe);
    // Another host removes Marlowe just before this page is read again.
    let step: "waiting" | "added" | "removed" = "waiting";
    beforeCalls(async (name) => {
      if (name === "add_pickup_player" && step === "waiting") step = "added";
      if (name === "get_pickup_session_as_host" && step === "added") {
        await removeByHost(session, "Marlowe");
        step = "removed";
      }
    });
    await button(page, "Add player").click();
    await expect.poll(() => step).toBe("removed");
    await expect(button(page, "Add player")).toBeVisible();
    await expect(field(page, "Name")).toHaveValue("Marlowe");
    expect(await namesIn(session)).toEqual([]);

    await field(page, "Name").fill("Nettle");
    await expectNewTick(page, session);
    await button(page, "Add player").click();
    await expect(added(page)).toHaveText("Nettle added.");
    expect(await namesIn(session)).toEqual(["Nettle"]);
  });
});

for (const way of ["a tap", "the keyboard"]) {
  test(`PICK-9 the tick can't be set with ${way} just after someone was added`, async ({ page }) => {
    const session = await createSession();
    await openWithClock(page, hostPath(session), button(page, "Add a player"));
    await startAdding(page, { name: "Marlowe", first: FILL });
    await button(page, "Add player").click();
    await expect(added(page)).toHaveText("Marlowe added.");
    const tick = field(page, "They're 18 or older");
    const set = async () => {
      if (way === "a tap") {
        // Playwright normally waits until something can be used.
        return page.getByText("They're 18 or older", { exact: true }).click({ force: true });
      }
      await tick.focus();
      await page.keyboard.press("Space");
    };
    await pressTooSoon(page, async () => {
      await set();
      await expect(tick).not.toBeChecked();
    });
    await expectReadyAgain(page, tick);
    // Not later either.
    await expect(tick).not.toBeChecked();
    if (way === "the keyboard") await expect(tick).toBeFocused();
    await set();
    await expect(tick).toBeChecked();

    // Without a press, it can be set again right after half a second.
    await fillHostForm(hostForm(page, "add"), { name: "Nettle", first: FILL });
    await button(page, "Add player").click();
    await expect(added(page)).toHaveText("Nettle added.");
    await page.clock.runFor(450);
    await expect(tick).toHaveAttribute("aria-disabled", "true");
    await page.clock.runFor(100);
    await expect(tick).not.toHaveAttribute("aria-disabled", "true");
    await tick.focus();
    await page.keyboard.press("Space");
    await expect(tick).toBeChecked();
  });
}

test("PICK-3 the form for adding is done after someone was added, until something is typed", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  const form = hostForm(page, "add");
  const done = form.getByRole("button", { name: "Done", exact: true });
  const cancel = form.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeVisible();
  await button(page, "Add player").click();
  await expect(added(page)).toHaveText("Marlowe added.");
  await expect(done).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await field(page, "Name").fill("Nettle");
  await expect(cancel).toBeVisible();
  await field(page, "Name").fill("");
  await expect(done).toBeVisible();

  await startChanging(page, 1);
  await button(page, "Remove player").click();
  await button(page, "Yes, remove").click();
  await expect(page.getByText("Marlowe removed.")).toBeVisible();
  await expect(added(page)).toHaveCount(0);
});

test("PICK-4 the host is told beside the players that the lineup is out of date", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 6);
  await page.goto(hostPath(session));
  await button(page, "Assign positions").click();
  await expect(heading(page, "Your lineup")).toBeVisible();
  const outOfDate = page.getByText(/ out of date\.$/);
  await expect(outOfDate).toHaveCount(0);
  await removeByHost(session, "Filler 1");
  await comeBack(page);
  await expect(outOfDate).toHaveText("The lineup is out of date.");
  const top = async (target: typeof outOfDate) => (await target.boundingBox())!.y;
  expect(await top(outOfDate)).toBeGreaterThan(await top(heading(page, "Players (5)")));
  expect(await top(outOfDate)).toBeLessThan(await top(button(page, "Add a player")));
  // Too few to make a new one.
  await removeByHost(session, "Filler 2");
  await comeBack(page);
  await expect(heading(page, "Players (4)")).toBeVisible();
  await expect(outOfDate).toHaveCount(0);

  await addPlayers(session, 14);
  await comeBack(page);
  await field(page, "Number of teams").selectOption("2");
  await button(page, "Reshuffle").click();
  await expect(heading(page, "Team 2")).toBeVisible();
  await expect(outOfDate).toHaveCount(0);
  await removeByHost(session, "Filler 3");
  await comeBack(page);
  await expect(outOfDate).toHaveText("The teams are out of date.");
});

test("PICK-1 PICK-4 the host page says how to join, what its link allows, and what to do next", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await expect(main(page)).toContainText(
    "anyone who has it can see everyone's choices, and change or remove players.",
  );
  const refresh = page.getByText("Press Refresh to see who has joined.");
  await expect(refresh).toBeVisible();
  const [joinPage] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: "If you're playing too, open it yourself to join" }).click(),
  ]);
  await expect(heading(joinPage, "Join this pickup session")).toBeVisible();
  expect(await joinPage.evaluate(() => [document.referrer, window.opener])).toEqual(["", null]);

  await addPlayers(session, 5);
  await comeBack(page);
  await expect(button(page, "Assign positions")).toBeVisible();
  await expect(refresh).toHaveCount(0);
  await button(page, "Assign positions").click();
  await expect(page.getByText("Show or tell anyone without a phone.")).toBeVisible();
});

test("PICK-6 deleting closed sessions skips one that is already being deleted", async () => {
  const [busy, free] = [await createSession(), await createSession()];
  await Promise.all([ageSession(busy, 8 * 24), ageSession(free, 8 * 24)]);
  const isThere = (session: Session) =>
    runAsOwner(
      `select count(*) from public.pickup_sessions where join_code = '${session.joinCode}'`,
    );
  const deleting = runAsOwner(
    `begin; delete from public.pickup_sessions where join_code = '${busy.joinCode}';
     select pg_sleep(3); rollback;`,
  );
  await expect
    .poll(() =>
      runAsOwner(
        `select count(*) from pg_stat_activity
         where wait_event = 'PgSleep' and query like '%${busy.joinCode}%'`,
      ),
    )
    .toBe("1");
  expect((await callDatabase("delete_closed_pickup_sessions")).error).toBeNull();
  expect(await isThere(free)).toBe("0");
  await deleting;
  // The other one was undone, so this one is for the next run.
  expect(await isThere(busy)).toBe("1");
});
