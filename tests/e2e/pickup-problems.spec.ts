// What people see when something breaks, and what direct calls can't do.
import { expect } from "@playwright/test";
import { connectionProblem, holdReplies, press, withBreakableDatabase } from "./breaking";
import {
  addPlayers,
  button,
  callDatabase,
  createSession,
  expectFieldError,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPath,
  join,
  joinPath,
  saveEntry,
  test,
  visibleText,
  type Player,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const aster: Player = { name: "Aster", first: "Libero", second: "Middle", sub: true };

test("a database that can't be reached is explained, and nothing typed is lost", async ({
  page,
}, testInfo) => {
  const session = await createSession();
  const secrets = [session.joinCode, session.hostToken, "Aster"];

  const log = await withBreakableDatabase(page, testInfo.parallelIndex, async (site, setLink, address) => {
    // While joining
    await page.goto(site + joinPath(session));
    await fillForm(page, aster);
    await field(page, "I'm 18 or older").check();
    setLink("down");
    await button(page, "Join").click();
    await expect(page.getByText("We can't reach our database")).toBeVisible();
    await expect(field(page, "Your name")).toHaveValue("Aster");
    await expect(field(page, "First choice")).toHaveValue("libero");
    await expect(field(page, "Second choice")).toHaveValue("middle");
    await expect(field(page, "I'm willing to be a sub")).toBeChecked();
    await expect(field(page, "I'm 18 or older")).toBeChecked();
    setLink("up");
    await button(page, "Join").click();
    await expect(heading(page, "You're in")).toBeVisible();
    const [cookie] = await page.context().cookies();
    secrets.push(address, cookie.value);

    // While removing
    await button(page, "Remove my entry").click();
    setLink("down");
    await button(page, "Yes, remove me").click();
    await expect(page.getByText("We can't reach our database")).toBeVisible();

    // While opening a page, which must not look like a wrong link
    for (const path of [joinPath(session), hostPath(session)]) {
      await page.goto(site + path);
      await expect(heading(page, "We can't open this session right now")).toBeVisible();
      expect(await visibleText(page)).not.toContain("isn't available");
      expect(await page.content()).not.toContain(address);
    }

    // While starting a session
    await page.goto(site);
    await button(page, "Start a pickup session").click();
    await expect(page.getByText("We can't reach our database")).toBeVisible();
  });

  expect(log).toContain("Pickup: get_pickup_session failed");
  for (const secret of secrets) expect(log).not.toContain(secret);
});

test("PICK-8 trying again is safe when the database saved an entry but never answered", async ({
  page,
}, testInfo) => {
  const session = await createSession();
  await withBreakableDatabase(page, testInfo.parallelIndex, async (site, setLink) => {
    await page.goto(site + joinPath(session));
    await fillForm(page, aster);
    await field(page, "I'm 18 or older").check();
    setLink("loses saving answers");
    await button(page, "Join").click();
    await expect(page.getByText("We can't reach our database")).toBeVisible({ timeout: 15_000 });
    expect((await getAsHost(session)).players).toHaveLength(1);
    await expect(field(page, "Your name")).toHaveValue("Aster");

    setLink("up");
    await button(page, "Join").click();
    await expect(heading(page, "You're in")).toBeVisible();
    expect((await getAsHost(session)).players).toHaveLength(1);

    // The entry really belongs to this device.
    await button(page, "Remove my entry").click();
    await button(page, "Yes, remove me").click();
    await expect(heading(page, "Join this pickup session")).toBeVisible();
    expect((await getAsHost(session)).players).toEqual([]);
  });
});

test("PICK-2 names in other alphabets are shown in full", async ({ newPerson }) => {
  const names = [
    "Ẫm Ộng Nguyễn Ặ",
    "ปิ่น ที่นี่ กุ้ง ฏุ",
    "श्रीं हूँ र्ट्रीं",
    "مُحَمَّدٌ إِلٰى",
    "نستعلیق گُڑیا ہے",
    "བསྒྲུབས་ སྒྲོལ་མ",
    "Å̊ Ç̣ Ǻngström",
  ];
  const session = await createSession();
  for (const name of names) await saveEntry(session, `device-${name}`, name);
  const page = await newPerson({ deviceScaleFactor: 3 });
  for (const path of [joinPath(session), hostPath(session)]) {
    await page.goto(path);
    // The links appear once the page is ready, and would change the picture.
    if (path === hostPath(session)) await expect(field(page, "Host link")).toHaveValue(/^http/);
    // The whole page, because what is cut off would be outside the name's row.
    const contained = await page.screenshot({ fullPage: true });
    for (const name of names) {
      // If nothing is being cut off, letting it overflow changes nothing.
      await page
        .getByRole("listitem")
        .getByText(name, { exact: true })
        .evaluate((element) => (element.closest("p")!.style.overflow = "visible"));
      const uncontained = await page.screenshot({ fullPage: true });
      expect(uncontained.equals(contained), `${name} on ${path}`).toBe(true);
    }
  }
});

test("PICK-8 Cancel does nothing while changes are being saved", async ({ page }) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Change my entry").click();
  await field(page, "Your name").fill("Aster Two");
  const nextReply = await holdReplies(page, joinPath(session));

  await press(page, "Save changes");
  await expect(button(page, "Saving…")).toBeFocused();
  await press(page, "Cancel");
  await expect(button(page, "Cancel")).toBeFocused();
  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Aster Two");

  // Once nothing is running, it works again.
  await press(page, "Cancel");
  await expect(heading(page, "You're in")).toBeVisible();
});

test("PICK-8 Keep my entry does nothing while the entry is being removed", async ({ page }) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Remove my entry").click();
  const nextReply = await holdReplies(page, joinPath(session));

  // It does nothing for the first second.
  await expect(button(page, "Yes, remove me")).toBeEnabled();
  await press(page, "Yes, remove me");
  await expect(button(page, "Yes, remove me")).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "Yes, remove me")).toBeFocused();
  await press(page, "Keep my entry");
  await expect(button(page, "Keep my entry")).toBeFocused();
  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();

  await press(page, "Keep my entry");
  await expect(heading(page, "You're in")).toBeVisible();
});

for (const [open, send, sending] of [
  ["Change my entry", "Save changes", "Saving…"],
  ["Remove my entry", "Yes, remove me", "Yes, remove me"],
]) {
  test(`QUAL-2 a problem that happens again after "${send}" is announced again`, async ({
    page,
  }) => {
    const session = await createSession();
    await join(page, session, aster);
    await button(page, open).click();
    const nextReply = await holdReplies(page, joinPath(session));
    // "Yes, remove me" does nothing for the first second.
    await expect(button(page, send)).toBeEnabled();
    await press(page, send);
    await nextReply("is lost");
    await expect(connectionProblem(page)).toBeVisible();

    // Screen readers only announce a message that wasn't there before.
    await press(page, send);
    await expect(connectionProblem(page)).toHaveCount(0);
    await expect(button(page, sending)).toBeFocused();
    await nextReply("is lost");
    await expect(connectionProblem(page)).toBeVisible();
    await expect(button(page, send)).toBeFocused();
  });
}

test('QUAL-2 a problem that happens again after "Start a pickup session" is announced again', async ({
  page,
}) => {
  const start = "Start a pickup session";
  await page.goto("/");
  const nextReply = await holdReplies(page, "/");
  await press(page, start);
  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();

  await press(page, start);
  await expect(connectionProblem(page)).toHaveCount(0);
  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();
});

test("QUAL-2 starting a session keeps keyboard focus while waiting, and only starts one", async ({
  page,
}) => {
  await page.goto("/");
  const nextReply = await holdReplies(page, "/");
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") sent += 1;
  });
  const start = button(page, "Start a pickup session");
  await press(page, "Start a pickup session");
  await expect(start).toHaveAttribute("aria-disabled", "true");
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();
  await expect(start).toBeFocused();
  expect(sent).toBe(1);

  await page.keyboard.press("Enter");
  await nextReply("arrives");
  await expect(heading(page, "Your pickup session")).toBeVisible();
  expect(sent).toBe(2);
});

test("PICK-6 someone who cancels a change and then leaves a full session is told it is full", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 41);
  await join(page, session, aster);
  await button(page, "Change my entry").click();
  await field(page, "Your name").fill("");
  await button(page, "Save changes").click();
  await expectFieldError(field(page, "Your name"));
  await button(page, "Cancel").click();
  await button(page, "Remove my entry").click();

  // Someone else takes the place before this page hears about it.
  const [cookie] = await page.context().cookies();
  await callDatabase("remove_pickup_entry", {
    p_join_code: session.joinCode,
    p_device_token: cookie.value,
  });
  expect((await saveEntry(session, "last", "Juniper")).ok).toBe(true);
  await button(page, "Yes, remove me").click();
  await expect(heading(page, "This session is full")).toBeVisible();
  await expect(button(page, "Join")).toHaveCount(0);
});

test("while joining, the button says so and keeps its place", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await fillForm(page, aster);
  await field(page, "I'm 18 or older").check();
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**" + joinPath(session), async (route) => {
    if (route.request().method() === "POST") await released;
    await route.fallback();
  });
  await button(page, "Join").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Joining…")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Joining…" })).toHaveCount(1);
  release();
  await expect(heading(page, "You're in")).toBeVisible();
});

test("PICK-6 a full session gives no cookie to someone it can't add", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await fillForm(page, aster);
  await field(page, "I'm 18 or older").check();
  await addPlayers(session, 42);
  await button(page, "Join").click();
  await expect(page.getByRole("alert").filter({ hasText: "This session is full" })).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Aster");
  expect(await page.context().cookies()).toEqual([]);
});

test("losing the connection is explained, and nothing typed is lost", { tag: "@quick" }, async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await fillForm(page, aster);
  await field(page, "I'm 18 or older").check();
  await page.context().setOffline(true);
  await button(page, "Join").click();
  await expect(page.getByText("Check your connection")).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Aster");
  await page.context().setOffline(false);
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();

  await page.goto("/");
  await expect(button(page, "Start a pickup session")).toBeEnabled();
  await page.context().setOffline(true);
  await button(page, "Start a pickup session").click();
  await expect(page.getByText("Check your connection")).toBeVisible();
});

test("pressing Join before the page is ready still works, and nothing typed is lost", async ({
  page,
}) => {
  const session = await createSession();
  // Holds the scripts back, like a slow phone.
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*.js", async (route) => {
    await released;
    await route.fallback();
  });
  await page.goto(joinPath(session), { waitUntil: "commit" });
  await fillForm(page, aster);
  await button(page, "Join").focus();
  await page.keyboard.press("Enter");
  release();

  await expectFieldError(field(page, "I'm 18 or older"));
  await expect(field(page, "Your name")).toHaveValue("Aster");
  await expect(field(page, "First choice")).toHaveValue("libero");
  await expect(field(page, "Second choice")).toHaveValue("middle");
  await expect(field(page, "I'm willing to be a sub")).toBeChecked();
  // The browser didn't send the form itself, which would put the name in here.
  expect(new URL(page.url()).search).toBe("");

  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
});

test("PICK-8 the device cookie is only sent over https on a site that uses it", async ({
  newPerson,
}) => {
  const session = await createSession();
  for (const protocol of ["http", "https"]) {
    // How Vercel tells the site which one the visitor used.
    const page = await newPerson({ extraHTTPHeaders: { "x-forwarded-proto": protocol } });
    await join(page, session, aster);
    const [cookie] = await page.context().cookies();
    expect(cookie).toMatchObject({
      secure: protocol === "https",
      httpOnly: true,
      sameSite: "Lax",
      path: joinPath(session),
    });
  }
});

test("PICK-9 changing an entry that is gone asks about age again", async ({ page }) => {
  const session = await createSession();
  await join(page, session, aster);
  const otherTab = await page.context().newPage();
  await otherTab.goto(joinPath(session));
  await button(otherTab, "Change my entry").click();
  await field(otherTab, "Your name").fill("Aster Two");

  await button(page, "Remove my entry").click();
  await button(page, "Yes, remove me").click();
  await expect(heading(page, "Join this pickup session")).toBeVisible();

  await button(otherTab, "Save changes").click();
  await expect(heading(otherTab, "Join this pickup session")).toBeVisible();
  await expectFieldError(field(otherTab, "I'm 18 or older"));
  await expect(field(otherTab, "Your name")).toHaveValue("Aster Two");
  expect((await getAsHost(session)).players).toEqual([]);

  await field(otherTab, "I'm 18 or older").check();
  await button(otherTab, "Join").click();
  await expect(heading(otherTab, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toHaveLength(1);
});

test("QUAL-3 calling the server directly with bad arguments changes nothing and never crashes", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  const sent = page.waitForRequest((request) => request.method() === "POST");
  await button(page, "Join").click();
  const headers = await (await sent).allHeaders();
  await expectFieldError(field(page, "Your name"));

  for (const body of [
    "[]",
    "[null,null]",
    '[{"a":1},"text"]',
    `["${session.joinCode}"]`,
    `["${session.joinCode}",{"name":"Aster"}]`,
    `["${"x".repeat(5000)}",[]]`,
  ]) {
    const response = await page.context().request.post(joinPath(session), {
      headers: {
        "next-action": headers["next-action"],
        accept: "text/x-component",
        origin: new URL(page.url()).origin,
        "content-type": "text/plain;charset=UTF-8",
      },
      data: body,
    });
    expect(response.status(), body).toBe(200);
    expect(await response.text(), body).toContain("This session isn't available");
  }
  expect((await getAsHost(session)).players).toEqual([]);
});

test("QUAL-2 focus follows the screen when it changes", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await button(page, "Join").click();
  await expect(field(page, "Your name")).toBeFocused();
  await join(page, session, aster);
  await expect(heading(page, "You're in")).toBeFocused();
  await button(page, "Change my entry").click();
  await expect(heading(page, "Change your entry")).toBeFocused();
});
