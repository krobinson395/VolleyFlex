// "Keeping pages up to date" in docs/design/pickup.md.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, holdReplies, press } from "./breaking";
import {
  addPlayers,
  button,
  callDatabase,
  comeBack,
  countSent,
  createSession,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPath,
  join,
  joinPath,
  main,
  settle,
  test,
  told,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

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

test("PICK-4 the host page is up to date after coming back to it", async ({ page }) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await expect(main(page)).toContainText("5 more to go");
  await addPlayers(session, 7);
  await comeBack(page);
  await expect(main(page)).toContainText("One team of 7.");
  await expect(heading(page, "Players (7)")).toBeVisible();
  await expect(page.getByText("Up to date")).toHaveCount(0);
});

test("PICK-7 the join page is up to date after coming back to it", async ({ page }) => {
  const session = await createSession();
  await join(page, session, { name: "Aster", first: "Setter", second: "Libero" });
  await addPlayers(session, 6);
  await saveLineup(session);
  await comeBack(page);
  await expect(main(page)).toContainText("You're playing Setter");
  await saveLineup(session, [...LINEUP].reverse());
  await comeBack(page);
  await expect(main(page)).toContainText("You're playing Libero");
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
      "We got no answer, so that may not have worked. Check your connection and try again. If it keeps happening, reload the page. That clears anything you've typed.",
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

/** Comes back to the page as soon as a button says this, before the page is even drawn. */
const whenItSays = (page: Page, waiting: string) =>
  page.evaluate((waiting) => {
    new MutationObserver((_changes, observer) => {
      const buttons = [...document.querySelectorAll("button")];
      if (!buttons.some((one) => one.textContent === waiting)) return;
      observer.disconnect();
      document.body.dataset.wasInTime = "yes";
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      document.dispatchEvent(new Event("visibilitychange"));
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, waiting);

test('an update never overtakes "Join"', async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 7);
  await page.goto(joinPath(session));
  await expect(button(page, "Join")).toBeVisible();
  const nextReply = await holdReplies(page, joinPath(session));
  const sent = countSent(page);
  await whenItSays(page, "Joining…");
  await press(page, "Join");
  await expect(page.locator("body[data-was-in-time]")).toHaveCount(1);
  await settle(page);
  expect(sent.count).toBe(1);

  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();
  await settle(page);
  expect(sent.count).toBe(1);
  await expect(page.getByText("Up to date")).toHaveCount(0);
  await expect(connectionProblem(page)).toBeVisible();
});
