import { spawn } from "node:child_process";
import { expect, type Page } from "@playwright/test";
import {
  addPlayers,
  ageSession,
  button,
  createSession,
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
  saveEntry,
  test,
  type Player,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const aster: Player = { name: "Aster", first: "Libero", second: "Middle", sub: true };
const bramble: Player = { name: "Bramble", first: "Setter", second: "Outside" };

async function expectUnavailable(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(404);
  await expect(page.locator("body")).toContainText("This session isn't available");
}

test("PICK-7 the page source holds no secret that its reader should not have", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const session = await createSession();
  const [player, visitor, host] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  await join(player, session, aster);
  const [cookie] = await player.context().cookies();

  const playerSource = await pageSource(player.context(), joinPath(session));
  const visitorSource = await pageSource(visitor.context(), joinPath(session));
  const hostSource = await pageSource(host.context(), hostPath(session));
  expect(playerSource).toContain("Aster");
  expect(visitorSource).toContain("Aster");
  expect(hostSource).toContain("Aster");
  for (const source of [playerSource, visitorSource]) {
    expect(source).not.toContain(session.hostToken);
  }
  for (const source of [playerSource, visitorSource, hostSource]) {
    expect(source).not.toContain(cookie.value);
  }
});

test("PICK-7 the page source does not depend on someone else's choices", async ({
  context,
}) => {
  const session = await createSession();
  // The form names every position, so look for words that come and go instead.
  const countWords = async () => {
    const source = await pageSource(context, joinPath(session));
    expect(source).toContain("Aster");
    return ["setter", "outside", "middle", "libero", "sub\\W{0,6}true"].map(
      (word) => source.match(new RegExp(word, "gi"))?.length ?? 0,
    );
  };
  await saveEntry(session, "aster", "Aster", "libero", "middle", true);
  const before = await countWords();
  await saveEntry(session, "aster", "Aster", "setter", "outside", false);
  expect(await countWords()).toEqual(before);
});

test("QUAL-3 secrets and the database address stay out of the console and other requests", async ({
  newPerson,
  baseURL,
}) => {
  const [host, player] = await Promise.all([newPerson(), newPerson()]);
  const consoleText: string[] = [];
  const requests: { url: string; referrer: string }[] = [];
  for (const page of [host, player]) {
    page.on("console", (message) => consoleText.push(message.text()));
    page.on("pageerror", (error) => consoleText.push(String(error)));
    page.on("request", (request) =>
      requests.push({
        url: request.url(),
        referrer: request.headers().referer ?? "",
      }),
    );
  }

  await host.goto("/");
  await button(host, "Start a pickup session").click();
  await expect(heading(host, "Your pickup session")).toBeVisible();
  const hostToken = host.url().split("/").at(-1)!;
  await hostPageWorks(host);
  const joinCode = (await field(host, "Join link").inputValue()).split("/").at(-1)!;
  const session = { hostToken, joinCode };

  await join(player, session, aster);
  const [cookie] = await player.context().cookies();
  await host.reload();
  await expect(main(host)).toContainText("Aster");
  await button(player, "Change my entry").click();
  await fillForm(player, bramble);
  const adult = field(player, "I'm 18 or older");
  if (await adult.isVisible()) await adult.check();
  await button(player, "Save changes").click();
  await expect(button(player, "Save changes")).toBeHidden();
  await button(player, "Remove my entry").click();
  await button(player, "Yes, remove me").click();
  await expect(heading(player, "Join this pickup session")).toBeVisible();

  for (const secret of [hostToken, joinCode, cookie.value]) {
    expect(consoleText.join("\n")).not.toContain(secret);
    expect(requests.filter(({ referrer }) => referrer.includes(secret))).toEqual([]);
  }

  // The browser only ever talks to the website, and its scripts don't know
  // where the database is.
  const outside = requests.filter(({ url }) => /^http/.test(url) && !url.startsWith(baseURL!));
  expect(outside).toEqual([]);
  const scripts = new Set(requests.map(({ url }) => url).filter((url) => /\.js(\?|$)/.test(url)));
  expect(scripts.size).toBeGreaterThan(0);
  const code = [
    await pageSource(host.context(), "/"),
    await pageSource(host.context(), hostPath(session)),
    await pageSource(host.context(), joinPath(session)),
    ...(await Promise.all(
      [...scripts].map(async (url) => (await host.context().request.get(url)).text()),
    )),
  ].join("\n");
  expect(code).not.toMatch(/127\.0\.0\.1:54321|SUPABASE_/);
});

test("PICK-8 the device cookie is only set on joining, is hidden from scripts and lasts until closing", async ({
  page,
}) => {
  const session = await createSession();
  await ageSession(session, 5 * 24);
  await page.goto(joinPath(session));
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  expect(await page.context().cookies()).toEqual([]);

  await join(page, session, aster);
  const cookies = await page.context().cookies();
  expect(cookies).toHaveLength(1);
  expect(cookies[0].httpOnly).toBe(true);
  expect(cookies[0].value.length).toBeGreaterThanOrEqual(32);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  const closes = Date.parse((await getAsHost(session)).closesAt) / 1000;
  expect(Math.abs(cookies[0].expires - closes)).toBeLessThan(60);
});

test("PICK-7 other sites can't show our pages inside their own", async ({ request }) => {
  const session = await createSession();
  for (const path of ["/", "/privacy", joinPath(session), hostPath(session), "/pickup/wrong-code"]) {
    const headers = (await request.get(path)).headers();
    expect
      .soft(headers["content-security-policy"], path)
      .toContain("frame-ancestors 'none'");
  }
});

test("PICK-7 pickup pages are not cached or indexed, and send no referrer", async ({
  request,
}) => {
  const session = await createSession();
  for (const path of [
    joinPath(session),
    hostPath(session),
    "/pickup/wrong-code",
    "/pickup/host/wrong-token",
  ]) {
    const response = await request.get(path);
    const headers = response.headers();
    expect.soft(headers["cache-control"], path).toContain("no-store");
    expect.soft(headers["referrer-policy"], path).toBe("no-referrer");
    const robots = headers["x-robots-tag"] ?? (await response.text());
    expect.soft(robots, path).toMatch(/noindex/);
  }
});

test("QUAL-3 wrong links show that the session isn't available", { tag: "@quick" }, async ({
  page,
}) => {
  const session = await createSession();
  for (const path of [
    "/pickup/wrong-code",
    "/pickup/host/wrong-token",
    `/pickup/${session.hostToken}`,
    `/pickup/host/${session.joinCode}`,
    `${joinPath(session)}x`,
    `${hostPath(session)}x`,
    `/pickup/${"q".repeat(1000)}`,
    `/pickup/${encodeURIComponent(`' or "x"='x'; --%<b>`)}`,
    "/pickup/fen%00tib",
  ]) {
    await expectUnavailable(page, path);
  }
});

test("PICK-6 a closed session looks the same as one that never existed", async ({
  newPerson,
}) => {
  const session = await createSession();
  const [player, late, host] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  await join(player, session, aster);
  await late.goto(joinPath(session));
  await fillForm(late, bramble);
  await field(late, "I'm 18 or older").check();

  await ageSession(session, 7 * 24);
  await expectUnavailable(player, joinPath(session));
  await expectUnavailable(host, hostPath(session));

  // The form was already open when the session closed.
  await button(late, "Join").click();
  await expect(late.locator("body")).toContainText("This session isn't available");
});

test("PICK-6 a full session cannot be joined, but its players can still change", async ({
  newPerson,
}) => {
  const session = await createSession();
  await addPlayers(session, 40);
  const [player, late, visitor] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  await join(player, session, aster);

  // One place is left when this form opens, and none when it is sent.
  await late.goto(joinPath(session));
  await fillForm(late, bramble);
  await field(late, "I'm 18 or older").check();
  expect((await saveEntry(session, "last", "Juniper")).ok).toBe(true);
  await button(late, "Join").click();
  await expect(late.locator("body")).toContainText("This session is full");

  await visitor.goto(joinPath(session));
  await expect(visitor.locator("body")).toContainText("This session is full");
  await expect(button(visitor, "Join")).toHaveCount(0);
  await expect(main(visitor)).toContainText("Juniper");

  await player.reload();
  await expect(heading(player, "You're in")).toBeVisible();
  await button(player, "Change my entry").click();
  await field(player, "Your name").fill("Aster Two");
  const adult = field(player, "I'm 18 or older");
  if (await adult.isVisible()) await adult.check();
  await button(player, "Save changes").click();
  await expect(main(player)).toContainText("Aster Two");
  expect((await getAsHost(session)).players).toHaveLength(42);
});

test("PICK-6 people joining at the same moment cannot go over 42", async () => {
  const session = await createSession();
  await addPlayers(session, 36);
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      saveEntry(session, `rush-${index}`, `Rush ${index}`),
    ),
  );
  expect(results.filter(({ ok }) => ok)).toHaveLength(6);
  expect(new Set(results.map(({ error }) => error))).toEqual(
    new Set([null, "session_full"]),
  );
  expect((await getAsHost(session)).players).toHaveLength(42);
});

test("PICK-8 one device joining several times at the same moment gets one entry", async () => {
  const session = await createSession();
  const results = await Promise.all(
    Array.from({ length: 10 }, () => saveEntry(session, "same", "Kelp")),
  );
  expect(results.map(({ error }) => error)).toEqual(Array(10).fill(null));
  expect((await getAsHost(session)).players).toHaveLength(1);
});

test("PICK-1 pickup is off when the database is not set up", async ({
  page,
}, testInfo) => {
  const port = 3200 + testInfo.parallelIndex;
  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--port", String(port)],
    // Empty rather than left out, so that a local .env file can't fill it in.
    { env: { ...process.env, SUPABASE_URL: "" }, stdio: "ignore" },
  );
  try {
    const site = `http://localhost:${port}`;
    await expect(async () => {
      expect((await page.goto(site))?.status()).toBe(200);
    }).toPass();
    await expect(page.getByText("Coming soon")).toBeVisible();
    await expect(button(page, "Start a pickup session")).toHaveCount(0);
    await expect(page.locator('a[href="/privacy"]')).toHaveCount(0);
    for (const path of ["/pickup/any-code", "/pickup/host/any-token", "/privacy"]) {
      expect((await page.goto(site + path))?.status(), path).toBe(404);
    }
    const policyText = await page.locator("body").innerText();
    await page.goto(`${site}/no-such-page`);
    expect(policyText, "like any page that doesn't exist").toBe(
      await page.locator("body").innerText(),
    );
    const { status } = await fetch(`${site}/api/delete-closed-sessions`);
    expect(status, "PICK-6 the address that deletes closed sessions").toBe(404);
  } finally {
    server.kill();
  }
});
