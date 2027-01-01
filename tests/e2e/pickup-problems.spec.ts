// What people see when something breaks, and what direct calls can't do.
import { expect } from "@playwright/test";
import { withBreakableDatabase } from "./breaking";
import {
  button,
  createSession,
  expectFieldError,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPath,
  joinPath,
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

test("losing the connection is explained, and nothing typed is lost", async ({ page }) => {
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
