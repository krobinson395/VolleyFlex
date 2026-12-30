// "Keeping pages up to date" in docs/design/pickup.md.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, holdReplies, press, withBreakableDatabase } from "./breaking";
import {
  addPlayers,
  ageSession,
  button,
  callDatabase,
  createSession,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPath,
  join,
  joinPath,
  main,
  saveEntry,
  test,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

type Way = "unlocking" | "Back" | "both";

/** Sends the events a browser sends when someone comes back to a page. */
const comeBack = (page: Page, way: Way = "unlocking") =>
  page.evaluate((way) => {
    if (way !== "unlocking") {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    }
    if (way !== "Back") document.dispatchEvent(new Event("visibilitychange"));
  }, way);

/** Counts what a page sends to the server, apart from opening pages. */
function countSent(page: Page) {
  const sent = { count: 0 };
  page.on("request", (request) => {
    if (request.method() === "POST" || "rsc" in request.headers()) sent.count += 1;
  });
  return sent;
}

const LINEUP = ["setter", "outside", "outside", "middle", "middle", "opposite", "libero"];

/** Saves one lineup without the website. The first player gets the first position. */
async function saveLineup(session: Session, positions = LINEUP) {
  const { error } = await callDatabase("save_pickup_teams", {
    p_host_token: session.hostToken,
    p_entries_version: (await getAsHost(session)).entriesVersion,
    p_placements: positions.map((position) => ({ team: 1, position, isSub: false })),
  });
  expect(error).toBeNull();
}

/** What someone is told about the whole page or form, wherever it is. */
const told = (page: Page, text: string | RegExp) =>
  page.getByRole("alert").filter({ hasText: text });

/** Long enough for an update that shouldn't happen to show itself. */
const settle = (page: Page) => page.waitForTimeout(700);

for (const way of ["unlocking", "Back"] as const) {
  test(`PICK-4 the host page is up to date after coming back to it (${way})`, async ({ page }) => {
    const session = await createSession();
    await page.goto(hostPath(session));
    await expect(main(page)).toContainText("5 more to go");
    await addPlayers(session, 7);
    await comeBack(page, way);
    await expect(main(page)).toContainText("One team of 7.");
    await expect(heading(page, "Players (7)")).toBeVisible();
    await expect(page.getByText("Up to date")).toHaveCount(0);
  });

  test(`PICK-7 the join page is up to date after coming back to it (${way})`, async ({ page }) => {
    const session = await createSession();
    await join(page, session, { name: "Aster", first: "Setter", second: "Libero" });
    await addPlayers(session, 6);
    await saveLineup(session);
    await comeBack(page, way);
    await expect(main(page)).toContainText("You're playing Setter");
    await saveLineup(session, [...LINEUP].reverse());
    await comeBack(page, way);
    await expect(main(page)).toContainText("You're playing Libero");
  });
}

test("one return updates the page once, even when the browser sends two events", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await expect(button(page, "Join")).toBeVisible();
  await settle(page);
  const sent = countSent(page);
  await saveEntry(session, "one", "Bramble");
  await comeBack(page, "both");
  await expect(main(page)).toContainText("Bramble");
  await settle(page);
  expect(sent.count).toBe(1);
  await comeBack(page, "both");
  await expect.poll(() => sent.count).toBe(2);
});

test("QUAL-2 Refresh brings both pages up to date, says so and keeps focus", async ({
  newPerson,
}) => {
  const session = await createSession();
  await addPlayers(session, 5);
  for (const path of [hostPath(session), joinPath(session)]) {
    const page = await newPerson();
    const { players } = await getAsHost(session);
    await page.goto(path);
    await expect(heading(page, `Players (${players.length})`)).toBeVisible();
    await saveEntry(session, `new-${players.length}`, `Kelp ${players.length}`);
    await press(page, "Refresh");
    await expect(heading(page, `Players (${players.length + 1})`)).toBeVisible();
    await expect(page.getByText("Up to date")).toBeVisible();
    await expect(button(page, "Refresh")).toBeFocused();
    await expect(main(page)).not.toContainText(/reload/i);
  }
});

test("QUAL-2 Refresh says so and keeps focus when it shows a player their lineup", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, { name: "Aster", first: "Setter", second: "Libero" });
  await addPlayers(session, 6);
  await saveLineup(session);
  await press(page, "Refresh");
  await expect(main(page)).toContainText("You're playing Setter");
  await expect(page.getByText("Up to date")).toBeVisible();
  await expect(button(page, "Refresh")).toBeFocused();
});

test("Refresh is there when a lineup takes the place of the list of names", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 7);
  await saveLineup(session);
  await page.goto(joinPath(session));
  await expect(heading(page, "Lineup")).toBeVisible();
  await expect(main(page)).toContainText("7 players");
  await saveEntry(session, "late", "Juniper");
  await button(page, "Refresh").click();
  await expect(main(page)).toContainText(/Not placed yet\s*Juniper/);
  await expect(main(page)).toContainText("8 players");
});

test("QUAL-2 focus keeps a place when Refresh finds enough players and its message goes", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 3);
  await page.goto(hostPath(session));
  await expect(button(page, "Refresh")).toHaveCount(2);
  await addPlayers(session, 5);
  // The first is beside "You need at least 5 players".
  await button(page, "Refresh").first().focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Assign positions")).toBeVisible();
  await expect(button(page, "Refresh")).toHaveCount(1);
  await expect(heading(page, "Assign positions")).toBeFocused();
});

test("QUAL-2 focus keeps a place when coming back finds only one team possible", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 10);
  await page.goto(hostPath(session));
  await field(page, "Number of teams").focus();
  await callDatabase("remove_pickup_entry", {
    p_join_code: session.joinCode,
    p_device_token: "filler-0".padEnd(40, "-"),
  });
  await comeBack(page);
  await expect(main(page)).toContainText("One team of 9.");
  await expect(heading(page, "Assign positions")).toBeFocused();
});

test("PICK-6 a form someone has started stays when the session fills up", async ({ newPerson }) => {
  const session = await createSession();
  await addPlayers(session, 41);
  const [typing, untouched] = await Promise.all([newPerson(), newPerson()]);
  await typing.goto(joinPath(session));
  await untouched.goto(joinPath(session));
  await fillForm(typing, { name: "Aster", first: "Libero", second: "Middle", sub: true });
  await field(typing, "Your name").focus();
  await addPlayers(session, 42);
  for (const page of [typing, untouched]) {
    await comeBack(page);
    await expect(heading(page, "Players (42)")).toBeVisible();
  }
  await expect(heading(untouched, "This session is full")).toBeVisible();
  await expect(button(untouched, "Join")).toHaveCount(0);
  await expect(untouched.locator("h1")).not.toBeFocused();

  await expect(field(typing, "Your name")).toBeFocused();
  await expect(field(typing, "Your name")).toHaveValue("Aster");
  await expect(field(typing, "First choice")).toHaveValue("libero");
  await expect(field(typing, "Second choice")).toHaveValue("middle");
  await expect(field(typing, "I'm willing to be a sub")).toBeChecked();

  // They are told without pressing Join, and until there is a place again.
  await expect(told(typing, "This session is full")).toBeVisible();
  await callDatabase("remove_pickup_entry", {
    p_join_code: session.joinCode,
    p_device_token: "filler-0".padEnd(40, "-"),
  });
  await comeBack(typing);
  await expect(heading(typing, "Players (41)")).toBeVisible();
  await expect(told(typing, /\w/)).toHaveCount(0);
  await expect(field(typing, "Your name")).toHaveValue("Aster");
});

test("PICK-6 news about the session takes the place of an older answer in the form", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 41);
  await page.goto(joinPath(session));
  await field(page, "Your name").fill("Aster");
  await page.context().setOffline(true);
  await button(page, "Join").click();
  await expect(connectionProblem(page)).toBeVisible();
  await page.context().setOffline(false);
  await addPlayers(session, 42);
  await comeBack(page);
  await expect(told(page, "This session is full")).toBeVisible();
  await expect(connectionProblem(page)).toHaveCount(0);

  // And the other way around.
  await page.context().setOffline(true);
  await button(page, "Join").click();
  await expect(connectionProblem(page)).toBeVisible();
});

for (const isFull of [false, true]) {
  test(`PICK-8 someone changing an entry that was removed is told so, and keeps the form (${isFull ? "full" : "not full"})`, async ({
    page,
  }) => {
    const session = await createSession();
    await join(page, session, { name: "Aster", first: "Setter", second: "Libero" });
    const other = await page.context().newPage();
    await other.goto(joinPath(session));
    await button(page, "Change my entry").click();
    await field(page, "First choice").selectOption({ label: "Middle" });
    await button(other, "Remove my entry").click();
    await button(other, "Yes, remove me").click();
    await expect(heading(other, "Join this pickup session")).toBeVisible();
    if (isFull) await addPlayers(session, 42);
    await comeBack(page);
    await expect(heading(page, `Players (${isFull ? 42 : 0})`)).toBeVisible();
    await expect(told(page, "Your entry has been removed.")).toBeVisible();
    await expect(told(page, "This session is full")).toHaveCount(isFull ? 1 : 0);
    await expect(told(page, "To rejoin, confirm that you're 18 or older")).toHaveCount(
      isFull ? 0 : 1,
    );
    await expect(field(page, "Your name")).toHaveValue("Aster");
    await expect(field(page, "First choice")).toHaveValue("middle");
    await expect(field(page, "Second choice")).toHaveValue("libero");
    if (isFull) return;

    await field(page, "I'm 18 or older").check();
    await button(page, "Join").click();
    await expect(heading(page, "You're in")).toBeVisible();
    await expect(told(page, /\w/)).toHaveCount(0);
  });
}

test("PICK-8 a form stays when its owner joins in another tab, or removes the entry there", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await field(page, "Your name").fill("Typed here");
  const other = await page.context().newPage();
  await join(other, session, { name: "Aster", first: "Setter", second: "Libero" });
  await comeBack(page);
  await expect(heading(page, "Players (1)")).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Typed here");
  await expect(field(page, "Your name")).toBeFocused();
  await expect(button(page, "Save changes")).toBeVisible();

  await button(other, "Remove my entry").click();
  await button(other, "Yes, remove me").click();
  await expect(heading(other, "Join this pickup session")).toBeVisible();
  await comeBack(page);
  await expect(heading(page, "Players (0)")).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Typed here");
  await expect(field(page, "I'm 18 or older")).toBeVisible();
});

test("QUAL-2 coming back doesn't move focus to an old mistake in the form", async ({ page }) => {
  const session = await createSession();
  await join(page, session, { name: "Aster", first: "Setter", second: "Libero" });
  await button(page, "Change my entry").click();
  await field(page, "Your name").fill("");
  await button(page, "Save changes").click();
  await expect(field(page, "Your name")).toBeFocused();
  await field(page, "First choice").focus();
  await saveEntry(session, "other", "Bramble");
  await comeBack(page);
  await expect(main(page)).toContainText("Bramble");
  await expect(field(page, "First choice")).toBeFocused();
  await expect(field(page, "Your name")).toHaveValue("");
});

test("coming back while a form is being sent sends nothing, and keeps the answer", async ({
  newPerson,
}) => {
  const session = await createSession();
  await addPlayers(session, 7);
  const [player, host] = await Promise.all([newPerson(), newPerson()]);
  await player.goto(joinPath(session));
  await host.goto(hostPath(session));
  for (const [page, path, send, waiting] of [
    [player, joinPath(session), "Join", "Joining…"],
    [host, hostPath(session), "Assign positions", "Assigning…"],
  ] as const) {
    await expect(button(page, send)).toBeVisible();
    const nextReply = await holdReplies(page, path);
    const sent = countSent(page);
    await press(page, send);
    await expect(button(page, waiting)).toBeVisible();
    await comeBack(page, "both");
    await settle(page);
    expect(sent.count).toBe(1);
    await nextReply("is lost");
    await expect(connectionProblem(page)).toBeVisible();

    // The answer is still there after the next return.
    await comeBack(page);
    await nextReply("arrives");
    await expect.poll(() => sent.count).toBe(2);
    await settle(page);
    await expect(connectionProblem(page)).toBeVisible();
  }
});

test("a return that fails takes away an earlier answer", async ({ newPerson }) => {
  const session = await createSession();
  await addPlayers(session, 6);
  for (const path of [hostPath(session), joinPath(session)]) {
    const page = await newPerson();
    await page.goto(path);
    await button(page, "Refresh").click();
    await expect(page.getByText("Up to date")).toBeVisible();
    await page.context().setOffline(true);
    const failed = page.waitForEvent("requestfailed");
    await comeBack(page);
    await failed;
    await settle(page);
    await expect(page.getByText("Up to date")).toHaveCount(0);
    await expect(connectionProblem(page)).toHaveCount(0);
  }
});

test("Refresh is answered when it's pressed while a return updates the page", async ({
  page,
}, testInfo) => {
  const session = await createSession();
  await addPlayers(session, 1);
  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, _setLink, _address, beforeCalls) => {
      await page.goto(site + joinPath(session));
      await expect(heading(page, "Players (1)")).toBeVisible();

      // An update reads the session twice: to check that it can, which answers
      // the action, and then to make the new page. So 2 is late in the update.
      let players = 1;
      for (const pressedDuring of [1, 2]) {
        let calls = 0;
        let release = () => {};
        const released = new Promise<void>((resolve) => (release = resolve));
        beforeCalls(() => {
          calls += 1;
          if (calls === pressedDuring) return released;
        });
        await comeBack(page);
        await expect.poll(() => calls).toBe(pressedDuring);
        await settle(page);
        await press(page, "Refresh");
        await saveEntry(session, `new-${players}`, "Kelp");
        players += 1;
        release();
        await expect(heading(page, `Players (${players})`)).toBeVisible();
        await expect(page.getByText("Up to date")).toBeVisible();

        // Nobody asked for an answer to this one.
        await saveEntry(session, `new-${players}`, "Kelp");
        players += 1;
        await comeBack(page);
        await expect(heading(page, `Players (${players})`)).toBeVisible();
        await settle(page);
        await expect(page.getByText("Up to date")).toHaveCount(0);
      }
    },
  );
});

test("Refresh waits while a form is being sent, and is then answered", async ({ newPerson }) => {
  const session = await createSession();
  await addPlayers(session, 7);
  const [player, host] = await Promise.all([newPerson(), newPerson()]);
  for (const [page, path, send, waiting] of [
    [player, joinPath(session), "Join", "Joining…"],
    [host, hostPath(session), "Assign positions", "Assigning…"],
  ] as const) {
    await page.goto(path);
    await button(page, "Refresh").click();
    await expect(page.getByText("Up to date")).toBeVisible();
    const nextReply = await holdReplies(page, path);
    const sent = countSent(page);
    await press(page, send);
    await expect(button(page, waiting)).toBeVisible();
    await expect(button(page, "Refresh")).toHaveAttribute("aria-disabled", "true");
    await press(page, "Refresh");
    await settle(page);
    expect(sent.count).toBe(1);
    await expect(page.getByText("Up to date")).toHaveCount(0);

    await nextReply("is lost");
    await expect(connectionProblem(page)).toBeVisible();
    await expect.poll(() => sent.count).toBe(2);
    await expect(page.getByText("Up to date")).toHaveCount(0);
    await nextReply("arrives");
    await expect(page.getByText("Up to date")).toBeVisible();
    await expect(button(page, "Refresh")).toBeFocused();
    await expect(button(page, "Refresh")).toHaveAttribute("aria-disabled", "false");
    await expect(connectionProblem(page)).toBeVisible();
    expect(sent.count).toBe(2);
  }
});

test("sending a form takes away an earlier answer to Refresh for good", async ({ newPerson }) => {
  const session = await createSession();
  await addPlayers(session, 7);
  const upToDate = (page: Page) => page.getByText("Up to date");
  const player = await newPerson();
  await player.goto(joinPath(session));
  await fillForm(player, { name: "Aster", first: "Setter", second: "Libero" });
  await field(player, "I'm 18 or older").check();
  await player.context().setOffline(true);
  await button(player, "Refresh").click();
  await expect(connectionProblem(player)).toBeVisible();
  await player.context().setOffline(false);
  await button(player, "Join").click();
  await expect(heading(player, "You're in")).toBeVisible();
  await settle(player);
  await expect(connectionProblem(player)).toHaveCount(0);

  const host = await newPerson();
  await host.goto(hostPath(session));
  await button(host, "Refresh").click();
  await expect(upToDate(host)).toBeVisible();
  await host.context().setOffline(true);
  await button(host, "Assign positions").click();
  await expect(connectionProblem(host)).toBeVisible();
  await settle(host);
  await expect(upToDate(host)).toHaveCount(0);
});

test("a press of Refresh is still answered when a form is sent during its update", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await field(page, "Your name").fill("Aster");
  const nextReply = await holdReplies(page, joinPath(session));
  await press(page, "Refresh");
  await expect(button(page, "Refresh")).toHaveAttribute("aria-disabled", "true");
  await press(page, "Join");
  await expect(button(page, "Joining…")).toBeVisible();
  // Coming back now is skipped, and doesn't take the answer away either.
  await comeBack(page);
  await nextReply("arrives");
  await nextReply("arrives");
  await expect(page.getByText("Up to date")).toBeVisible();
  await expect(field(page, "First choice")).toHaveAttribute("aria-invalid", "true");
});

for (const way of ["coming back", "saving"] as const) {
  test(`PICK-6 cancelling a change after the session closed shows that it isn't available (told by ${way})`, async ({
    page,
  }) => {
    const session = await createSession();
    await join(page, session, { name: "Aster", first: "Setter", second: "Libero" });
    await button(page, "Change my entry").click();
    await field(page, "Your name").fill("Aster B");
    await ageSession(session, 7 * 24);
    if (way === "coming back") await comeBack(page);
    else await button(page, "Save changes").click();
    await expect(told(page, "This session isn't available")).toBeVisible();
    await button(page, "Cancel").click();
    await expect(heading(page, "This session isn't available")).toBeVisible();
    await expect(heading(page, "You're in")).toHaveCount(0);
  });
}

test("PICK-8 a message about joining goes when the page shows that it worked", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await fillForm(page, { name: "Aster", first: "Setter", second: "Libero" });
  await field(page, "I'm 18 or older").check();
  // The second request saves the entry. Its reply is lost.
  let sent = 0;
  await page.route("**" + joinPath(session), async (route) => {
    if (route.request().method() !== "POST" || ++sent !== 2) return route.fallback();
    await route.fetch();
    await route.abort("connectionreset");
  });
  await button(page, "Join").click();
  await expect(connectionProblem(page)).toBeVisible();
  await field(page, "Your name").fill("Aster B");
  await comeBack(page);
  await expect(heading(page, "Change your entry")).toBeVisible();
  await expect(told(page, /\w/)).toHaveCount(0);
  await expect(field(page, "Your name")).toHaveValue("Aster B");
  await expect(field(page, "First choice")).toHaveValue("setter");
});

test("QUAL-2 focus goes to the main button when an update removes what had it", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await field(page, "Your name").fill("Typed here");
  const other = await page.context().newPage();
  const joinThere = () => join(other, session, { name: "Aster", first: "Setter", second: "Libero" });
  const leaveThere = async () => {
    await button(other, "Remove my entry").click();
    await button(other, "Yes, remove me").click();
    await expect(heading(other, "Join this pickup session")).toBeVisible();
  };

  await joinThere();
  await field(page, "I'm 18 or older").focus();
  await comeBack(page);
  await expect(button(page, "Save changes")).toBeFocused();

  await leaveThere();
  await button(page, "Cancel").focus();
  await comeBack(page);
  await expect(button(page, "Join")).toBeFocused();

  // Focus that isn't on something that goes stays where it is, or nowhere.
  await joinThere();
  await field(page, "First choice").focus();
  await comeBack(page);
  await expect(button(page, "Save changes")).toBeVisible();
  await expect(field(page, "First choice")).toBeFocused();
  await leaveThere();
  await field(page, "First choice").blur();
  await comeBack(page);
  await expect(button(page, "Join")).toBeVisible();
  await settle(page);
  await expect(page.locator("body")).toBeFocused();
});

test("without a connection the page stays as it is, and only Refresh says so", async ({
  newPerson,
}) => {
  const session = await createSession();
  await addPlayers(session, 6);
  for (const path of [hostPath(session), joinPath(session)]) {
    const page = await newPerson();
    await page.goto(path);
    await expect(heading(page, "Players (6)")).toBeVisible();
    if (path === joinPath(session)) await field(page, "Your name").fill("Aster");
    await page.context().setOffline(true);
    await comeBack(page, "both");
    await settle(page);
    await expect(heading(page, "Players (6)")).toBeVisible();
    await expect(connectionProblem(page)).toHaveCount(0);

    await button(page, "Refresh").click();
    await expect(connectionProblem(page)).toHaveText(
      "That didn't work. Check your connection and try again. If you're online and it keeps happening, reload the page. That clears anything you've typed.",
    );
    await expect(page.getByText("Up to date")).toHaveCount(0);
    await expect(heading(page, "Players (6)")).toBeVisible();

    await page.context().setOffline(false);
    await button(page, "Refresh").click();
    await expect(page.getByText("Up to date")).toBeVisible();
    await expect(connectionProblem(page)).toHaveCount(0);
    if (path === joinPath(session)) {
      await expect(field(page, "Your name")).toHaveValue("Aster");
    }
  }
});

test("a database that can't be reached doesn't take the page away", async ({ page }, testInfo) => {
  const session = await createSession();
  await addPlayers(session, 6);
  await withBreakableDatabase(page, testInfo.parallelIndex, async (site, setLink) => {
    await page.goto(site + joinPath(session));
    await field(page, "Your name").fill("Aster");
    setLink("down");
    await comeBack(page);
    await settle(page);
    await expect(field(page, "Your name")).toHaveValue("Aster");
    await expect(page.getByText("We can't reach our database")).toHaveCount(0);
    await button(page, "Refresh").click();
    await expect(page.getByText("We can't reach our database")).toBeVisible();
    await expect(field(page, "Your name")).toHaveValue("Aster");
  });
});

test("PICK-6 a session that closed is noticed on return, but a started form stays", async ({
  newPerson,
}) => {
  const session = await createSession();
  await addPlayers(session, 5);
  const [host, visitor, typing] = await Promise.all([newPerson(), newPerson(), newPerson()]);
  await host.goto(hostPath(session));
  await visitor.goto(joinPath(session));
  await typing.goto(joinPath(session));
  await field(typing, "Your name").fill("Aster");
  await ageSession(session, 7 * 24);
  for (const page of [host, visitor, typing]) await comeBack(page);
  for (const page of [host, visitor]) {
    await expect(heading(page, "This session isn't available")).toBeVisible();
  }
  await expect(told(typing, "This session isn't available")).toBeVisible();
  await expect(field(typing, "Your name")).toHaveValue("Aster");

  // Beside Refresh too, because every press gets an answer.
  await button(typing, "Refresh").click();
  await expect(told(typing, "This session isn't available")).toHaveCount(2);
  await expect(field(typing, "Your name")).toHaveValue("Aster");
});

test("PICK-4 the host page is up to date after going back and forward between our pages", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "Start a pickup session").click();
  await expect(heading(page, "Your pickup session")).toBeVisible();
  const hostToken = page.url().split("/").at(-1)!;
  const joinCode = (await field(page, "Join link").inputValue()).split("/").at(-1)!;
  await page.goBack();
  await expect(button(page, "Start a pickup session")).toBeVisible();
  await addPlayers({ hostToken, joinCode }, 7);
  await page.goForward();
  await expect(main(page)).toContainText("One team of 7.");
});
