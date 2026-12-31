// More of "Weak signal" in docs/design/pickup.md: coming back during an update,
// pages that can't load, messages that stop being true, and repeated taps.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, holdAnswers, openWithClock, press } from "./breaking";
import {
  addPlayers,
  ageSession,
  button,
  comeBack,
  countSent,
  createSession,
  expectFieldError,
  expectFitsLargeText,
  expectScreenPasses,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPageWorks,
  hostPath,
  join,
  joinPath,
  main,
  pageSource,
  removeByHost,
  saveEntry,
  settle,
  test,
  told,
  type Player,
} from "./pickup";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

const START = "Start a pickup session";
const UNAVAILABLE = "This session isn't available";
const aster: Player = { name: "Aster", first: "Setter", second: "Libero" };
const upToDate = (page: Page) => page.getByText("Up to date", { exact: true });

/** Only server actions have a time limit, so an open page may need nothing else. */
const failPageRequests = (page: Page) =>
  page.route("**", (route) =>
    route.request().method() === "GET" ? route.abort("connectionreset") : route.fallback(),
  );

for (const isPressed of [false, true]) {
  test(`coming back gives up on an update that hangs and starts another (${isPressed ? "after Refresh" : "nobody asked"})`, async ({
    page,
  }) => {
    const session = await createSession();
    await addPlayers(session, 6);
    await openWithClock(page, hostPath(session), heading(page, "Players (6)"));
    const sent = countSent(page);
    const [first] = await holdAnswers(page, 1);
    if (isPressed) await press(page, "Refresh");
    else await comeBack(page);
    await first.isDone();
    await saveEntry(session, "late", "Juniper");

    // The clock stands still, so this can't wait for the limit.
    await comeBack(page, "both");
    await expect(heading(page, "Players (7)")).toBeVisible();
    await expect(upToDate(page)).toHaveCount(isPressed ? 1 : 0);
    await expect(connectionProblem(page)).toHaveCount(0);
    await settle(page);
    expect(sent.count).toBe(2);
  });
}

test("PICK-8 saving an entry that the host removed needs nothing but the form's own request", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Change my entry").click();
  await field(page, "Your name").fill("Aster Two");
  await removeByHost(session, "Aster");
  await failPageRequests(page);
  await button(page, "Save changes").click();
  await expect(told(page, "Your entry has been removed.")).toBeVisible();
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  await expectFieldError(field(page, "I'm 18 or older"));
  await expect(field(page, "Your name")).toHaveValue("Aster Two");
  await expect(heading(page, "Players (0)")).toBeVisible();
});

test("PICK-8 someone whose cookies are cleared while changing their entry is told, and can rejoin", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Change my entry").click();
  await page.context().clearCookies();
  await field(page, "Your name").fill("Aster Two");
  await button(page, "Save changes").click();
  await expect(told(page, "Your entry has been removed.")).toBeVisible();
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  await expectFieldError(field(page, "I'm 18 or older"));
  await expect(field(page, "Your name")).toHaveValue("Aster Two");

  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
  await expect(main(page)).toContainText("Aster Two");
});

test("PICK-2 someone new who forgets the tick keeps everything typed", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await fillForm(page, { ...aster, sub: true });
  await addPlayers(session, 3);
  await button(page, "Join").click();
  await expectFieldError(field(page, "I'm 18 or older"));
  await expect(heading(page, "Players (3)")).toBeVisible();
  await expect(field(page, "I'm 18 or older")).toBeFocused();
  await expect(field(page, "Your name")).toHaveValue("Aster");
  await expect(field(page, "First choice")).toHaveValue("setter");
  await expect(field(page, "Second choice")).toHaveValue("libero");
  await expect(field(page, "I'm willing to be a sub")).toBeChecked();
  await expect(told(page, /\w/)).toHaveCount(0);
});

test("PICK-6 a page without forms shows that its session closed without another request", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await expect(heading(page, "Players (0)")).toBeVisible();
  await ageSession(session, 7 * 24);
  await failPageRequests(page);
  await comeBack(page);
  await expect(heading(page, UNAVAILABLE)).toBeVisible();
  await expect(page).toHaveTitle(`${UNAVAILABLE} | VolleyFlex`);
  await expect(heading(page, "Your pickup session")).toHaveCount(0);
});

test("PICK-6 Cancel after the session closed doesn't wait for an update that hangs", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Change my entry").click();
  await field(page, "Your name").fill("Aster Two");
  await ageSession(session, 7 * 24);
  await comeBack(page);
  await expect(told(page, UNAVAILABLE)).toBeVisible();
  await settle(page);

  await failPageRequests(page);
  const [update] = await holdAnswers(page, 1);
  await comeBack(page);
  await update.isDone();
  await button(page, "Cancel").click();
  await expect(heading(page, UNAVAILABLE)).toBeVisible();
  await expect(page).toHaveTitle(`${UNAVAILABLE} | VolleyFlex`);
  await expect(heading(page, "You're in")).toHaveCount(0);
});

test("PICK-1 the host page opens even if its scripts hang, and Back brings a working button", async ({
  page,
}) => {
  await page.goto("/");
  await expect(button(page, START)).toBeVisible();
  let isHanging = true;
  await page.route("**/*.js*", (route) => (isHanging ? undefined : route.fallback()));
  await press(page, START);
  await expect(page).toHaveURL(/\/pickup\/host\/[\w-]+$/);
  await expect(heading(page, "Your pickup session")).toBeVisible();

  isHanging = false;
  await page.goBack({ waitUntil: "commit" });
  await expect(button(page, START)).toHaveAttribute("aria-disabled", "false");
  await press(page, START);
  await expect(heading(page, "Your pickup session")).toBeVisible();
});

/**
 * Lets the home page start to open host pages, and stay where it is, as it does
 * when someone stops the loading. Playwright can't look at a page that is loading.
 */
async function stayOnHomePage(page: Page) {
  const state = { stays: true, opened: [] as string[] };
  await page.route("**/pickup/host/*", (route) => {
    state.opened.push(new URL(route.request().url()).pathname);
    return state.stays ? route.fulfill({ status: 204 }) : route.fallback();
  });
  return state;
}
const slow = (page: Page) => page.getByText("Still trying. Your signal may be weak.");
const ready = (page: Page) => page.getByText("Your session is ready.");
const readyLink = (page: Page) =>
  page.getByRole("link", { name: "Open your session", exact: true });

test("PICK-1 the start button waits while the host page opens, and works when it's brought back", async ({
  page,
}) => {
  await openWithClock(page, "/", button(page, START));
  const state = await stayOnHomePage(page);
  await press(page, START);
  await expect.poll(() => state.opened.length).toBe(1);
  await page.clock.runFor(19_000);
  await expect(button(page, START)).toHaveAttribute("aria-disabled", "true");
  await expect(slow(page)).toHaveCSS("font-weight", "700");
  await expect(connectionProblem(page)).toHaveCount(0);

  // What the browser sends when it leaves a page, and brings it back as it was.
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  });
  await page.clock.runFor(30_000);
  await expect(ready(page)).toHaveCount(0);
  await comeBack(page, "Back");
  await expect(button(page, START)).toHaveAttribute("aria-disabled", "false");
  await expect(slow(page)).toHaveCount(0);
  await page.clock.runFor(30_000);
  await expect(ready(page)).toHaveCount(0);
  state.stays = false;
  await press(page, START);
  await expect(heading(page, "Your pickup session")).toBeVisible();
});

test("PICK-1 QUAL-2 a session that was started but not opened has a link on the home page", async ({
  page,
}) => {
  await openWithClock(page, "/", button(page, START));
  const state = await stayOnHomePage(page);
  for (const count of [1, 2]) {
    await press(page, START);
    await expect.poll(() => state.opened.length).toBe(count);
    await page.clock.runFor(19_900);
    await expect(button(page, START)).toHaveAttribute("aria-disabled", "true");
    await expect(ready(page)).toHaveCount(0);
    await page.clock.runFor(200);
    await expect(ready(page)).toBeVisible();
    await expect(readyLink(page)).toHaveAttribute("href", state.opened[count - 1]);
    await expect(slow(page)).toHaveCount(0);
    await expect(button(page, START)).toHaveAttribute("aria-disabled", "false");
    await expect(button(page, START)).toBeFocused();
  }
  // The second one took the place of the first.
  expect(state.opened[1]).not.toBe(state.opened[0]);

  // Another one that fails doesn't take the link away.
  await page.context().setOffline(true);
  await press(page, START);
  await expect(connectionProblem(page)).toBeVisible();
  await expect(readyLink(page)).toHaveAttribute("href", state.opened[1]);
  await page.context().setOffline(false);

  // Someone who opened it and came back is starting afresh.
  await comeBack(page, "Back");
  await expect(ready(page)).toHaveCount(0);
});

test("PICK-1 QUAL-1 QUAL-2 the link to a session that is ready fits, and opens it", async ({
  page,
}) => {
  await openWithClock(page, "/", button(page, START));
  const state = await stayOnHomePage(page);
  await press(page, START);
  await expect.poll(() => state.opened.length).toBe(1);
  await page.clock.runFor(20_100);
  await expect(readyLink(page)).toBeVisible();
  await page.clock.resume();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expectScreenPasses(page, colorScheme, `home page, session ready, ${colorScheme}`);
  }
  await expectFitsLargeText(page, "home page, session ready");
  state.stays = false;
  await readyLink(page).click();
  await expect(heading(page, "Your pickup session")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(state.opened[0]);
});

test("PICK-4 the message about assigning goes when the page shows that it worked", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 7);
  await page.goto(hostPath(session));
  await expect(button(page, "Assign positions")).toBeVisible();
  for (const send of ["Assign positions", "Reshuffle"]) {
    // The server does the work, and its answer is lost.
    let isLost = false;
    await page.route("**" + hostPath(session), async (route) => {
      if (route.request().method() !== "POST" || isLost) return route.fallback();
      isLost = true;
      await route.fetch();
      await route.abort("connectionreset");
    });
    await button(page, send).click();
    await expect(connectionProblem(page)).toBeVisible();
    await comeBack(page);
    await expect(connectionProblem(page)).toHaveCount(0);
    await expect(heading(page, "Your lineup")).toBeVisible();
  }
});

test("PICK-4 the message about assigning stays while the teams are the same", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 8);
  await page.goto(hostPath(session));
  await button(page, "Assign positions").click();
  await expect(heading(page, "Your lineup")).toBeVisible();
  await page.context().setOffline(true);
  await button(page, "Reshuffle").click();
  await expect(connectionProblem(page)).toBeVisible();
  await page.context().setOffline(false);

  // Someone who leaves, or joins, changes the players and not the teams.
  await removeByHost(session, "Filler 1");
  await comeBack(page);
  await expect(heading(page, "Players (7)")).toBeVisible();
  await expect(connectionProblem(page)).toBeVisible();
  await saveEntry(session, "late", "Juniper");
  await comeBack(page);
  await expect(heading(page, "Players (8)")).toBeVisible();
  await expect(connectionProblem(page)).toBeVisible();
});

for (const [send, next, waiting] of [
  ["Close to new players", "Open to new players", "Closing…"],
  ["Assign positions", "Reshuffle", "Assigning…"],
]) {
  test(`PICK-3 PICK-4 tapping "${send}" again and again sends it once`, async ({ page }) => {
    const session = await createSession();
    await addPlayers(session, 7);
    await openWithClock(page, hostPath(session), button(page, send));
    const sent = countSent(page);
    await press(page, send);
    await expect(button(page, waiting).or(button(page, next))).toBeVisible();
    await expect(button(page, next)).toHaveAttribute("aria-disabled", "true");
    const before = await getAsHost(session);
    for (let taps = 0; taps < 4; taps += 1) {
      await page.clock.runFor(450);
      await page.keyboard.press("Enter");
    }
    await expect(button(page, next)).toBeFocused();
    await settle(page);
    expect(sent.count).toBe(1);
    expect(await getAsHost(session)).toEqual(before);

    // Half a second after the last tap, and not later.
    await page.clock.runFor(450);
    await expect(button(page, next)).toHaveAttribute("aria-disabled", "true");
    await page.clock.runFor(100);
    await expect(button(page, next)).toHaveAttribute("aria-disabled", "false");
    await expect(button(page, next)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => sent.count).toBe(2);
  });
}

test("PICK-4 tapping on after the site gave up on assigning doesn't send it again", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 7);
  await openWithClock(page, hostPath(session), button(page, "Assign positions"));
  const sent = countSent(page);
  const [answer] = await holdAnswers(page, 1);
  await press(page, "Assign positions");
  await answer.isDone();
  await page.clock.runFor(20_100);
  await expect(connectionProblem(page)).toBeVisible();
  for (let taps = 0; taps < 3; taps += 1) {
    await expect(button(page, "Assign positions")).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    await page.clock.runFor(450);
  }
  await settle(page);
  expect(sent.count).toBe(1);
  await page.clock.runFor(100);
  await expect(button(page, "Assign positions")).toHaveAttribute("aria-disabled", "false");
  await expect(button(page, "Assign positions")).toBeFocused();
});

test("PICK-2 an update given up for a form with a mistake runs again after it", async ({ page }) => {
  const session = await createSession();
  await openWithClock(page, joinPath(session), button(page, "Join"));
  await field(page, "I'm 18 or older").check();
  const [update] = await holdAnswers(page, 1);
  await comeBack(page);
  await update.isDone();
  await saveEntry(session, "late", "Juniper");
  await press(page, "Join");
  await expect(main(page)).toContainText("Enter your name.");
  await expect(heading(page, "Players (1)")).toBeVisible();
  await expect(main(page)).toContainText("Juniper");
  await expect(main(page)).toContainText("Enter your name.");
  await expect(upToDate(page)).toHaveCount(0);
});

test("PICK-1 the links on the host page can be read before its scripts run, and copied after", async ({
  newPerson,
  baseURL,
}) => {
  const session = await createSession();
  const { port } = new URL(baseURL!);
  // How Vercel tells the site which address the visitor used. It's wrong here on
  // purpose: only the page's scripts can find that out.
  const page = await newPerson({ extraHTTPHeaders: { "x-forwarded-proto": "https" } });
  await page.addInitScript(() => {
    const writeText = async (text: string) => {
      document.documentElement.dataset.copied = text;
    };
    Object.defineProperty(navigator, "clipboard", { value: { writeText } });
  });
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*.js", async (route) => {
    await released;
    await route.fallback();
  });
  await page.goto(hostPath(session), { waitUntil: "commit" });

  const copy = button(page, "Copy join link");
  const look = () =>
    copy.evaluate((element) => {
      const { opacity, color, backgroundColor } = getComputedStyle(element);
      return { opacity, color, backgroundColor };
    });
  await expect(field(page, "Join link")).toHaveValue(`https://localhost:${port}${joinPath(session)}`);
  await expect(field(page, "Host link")).toHaveValue(`https://localhost:${port}${hostPath(session)}`);
  await expect(copy).toBeDisabled();
  await expect(button(page, "Copy host link")).toBeDisabled();
  const lookBefore = await look();

  release();
  await hostPageWorks(page);
  await expect(copy).toBeEnabled();
  expect(await look()).not.toEqual(lookBefore);
  const joinLink = baseURL + joinPath(session);
  await expect(field(page, "Join link")).toHaveValue(joinLink);
  await expect(field(page, "Host link")).toHaveValue(baseURL + hostPath(session));
  await copy.click();
  await expect(page.locator("html")).toHaveAttribute("data-copied", joinLink);

  // In the page as it is sent, for whichever address was asked for.
  const site = `http://127.0.0.1:${port}`;
  const source = await pageSource((await newPerson()).context(), site + hostPath(session));
  for (const path of [joinPath(session), hostPath(session)]) {
    expect(source).toContain(`value="${site}${path}"`);
  }
});
