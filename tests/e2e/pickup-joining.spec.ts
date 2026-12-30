import { expect, type Page, type Route } from "@playwright/test";
import {
  PLAYER_ID,
  addPlayers,
  button,
  createSession,
  expectFieldError,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPath,
  join,
  joinPath,
  main,
  test,
  visibleText,
  type Player,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const aster: Player = { name: "Aster", first: "Libero", second: "Middle", sub: true };
const bramble: Player = { name: "Bramble", first: "Setter", second: "Outside" };

test("PICK-1 anyone can start a session and share the join link", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const host = await newPerson();
  await host.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.copied = text;
        },
      },
    });
  });
  const copied = () =>
    host.evaluate(() => document.documentElement.dataset.copied);

  await host.goto("/");
  await button(host, "Start a pickup session").click();
  await expect(heading(host, "Your pickup session")).toBeVisible();
  expect(new URL(host.url()).pathname).toMatch(/^\/pickup\/host\/[\w-]+$/);

  await expect(field(host, "Host link")).toHaveValue(host.url());
  const joinLink = await field(host, "Join link").inputValue();
  expect(joinLink).toMatch(/^http:\/\/localhost:\d+\/pickup\/[\w-]+$/);

  await button(host, "Copy join link").click();
  await expect.poll(copied).toBe(joinLink);
  await button(host, "Copy host link").click();
  await expect.poll(copied).toBe(host.url());

  const text = await visibleText(host);
  expect(text).toMatch(/private/i);
  expect(text).toMatch(/save/i);

  const player = await newPerson();
  await player.goto(joinLink);
  await expect(heading(player, "Join this pickup session")).toBeVisible();
});

test("PICK-6 the host page says when the session closes", async ({ page }) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await expect(heading(page, "Your pickup session")).toBeVisible();
  // Any time zone is accepted, so the date may be a day either side.
  const closes = Date.parse((await getAsHost(session)).closesAt);
  const days = [-1, 0, 1].map((offset) =>
    new Date(closes + offset * 24 * 60 * 60 * 1000).getUTCDate(),
  );
  const text = await visibleText(page);
  expect(text).toMatch(/clos/i);
  expect(text).toMatch(new RegExp(`\\b0?(${days.join("|")})\\b`));
});

test("PICK-1 only the link copied last says Copied", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } });
  });
  const session = await createSession();
  await page.goto(hostPath(session));
  const copied = main(page).getByText("Copied", { exact: true });
  // Which button the word comes after, so that it can't sit beside the wrong one.
  const copiedAfter = () =>
    copied.evaluate((element) => {
      const buttons = [...document.querySelectorAll("button")].filter(
        (one) =>
          one.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      return buttons.at(-1)?.textContent;
    });

  for (const name of ["Copy join link", "Copy host link", "Copy join link"]) {
    await button(page, name).click();
    await expect.poll(copiedAfter).toBe(name);
    await expect(copied).toHaveCount(1);
  }
});

test("PICK-7 people are told who can see what before they join", async ({ page }) => {
  await page.goto(joinPath(await createSession()));
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  await expect(main(page)).toContainText(/link can see your name/i);
  await expect(main(page)).toContainText(/only the host can see your choices/i);
});

test("PICK-6 the list agrees when the session fills up while someone is joining", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 1);
  await page.goto(joinPath(session));
  await fillForm(page, aster);
  await field(page, "I'm 18 or older").check();
  await addPlayers(session, 42);

  await button(page, "Join").click();
  await expect(main(page)).toContainText(/session is full/i);
  await expect(heading(page, "Players (42)")).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Aster");
});

test("PICK-8 saving changes to a removed entry says that it was removed", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Change my entry").click();
  const otherTab = await page.context().newPage();
  await otherTab.goto(joinPath(session));
  await button(otherTab, "Remove my entry").click();
  await button(otherTab, "Yes, remove me").click();
  await expect(heading(otherTab, "Join this pickup session")).toBeVisible();

  await field(page, "Your name").fill("Aster Two");
  await button(page, "Save changes").click();
  await expect(page.getByRole("alert").filter({ hasText: /removed/i })).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Aster Two");
  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toHaveLength(1);
});

// These two are 25 hours apart, so they are never on the same date.
for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
  test.describe(`in ${timeZone}`, () => {
    test.use({ timezoneId: timeZone, locale: "en-US" });

    test("PICK-6 the closing time is in the visitor's own time zone", async ({ page }) => {
      const session = await createSession();
      const closes = new Date((await getAsHost(session)).closesAt);
      const part = (type: string, options: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat("en-US", { timeZone, ...options })
          .formatToParts(closes)
          .find((found) => found.type === type)!.value;
      await page.goto(hostPath(session));

      const day = part("day", { day: "numeric" });
      await expect(main(page)).toContainText(new RegExp(`\\b0?${day}\\b`));
      const names = (["short", "long"] as const).map((timeZoneName) =>
        part("timeZoneName", { timeZoneName }).replace("+", "\\+"),
      );
      await expect(main(page)).toContainText(new RegExp(names.join("|")));
    });
  });
}

test("PICK-2 PICK-7 two people join, and only the host sees their choices", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, first, second, visitor] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  await join(first, session, aster);
  await join(second, session, bramble);
  await first.reload();

  // Each sees both names, and their own choices only.
  await expect(main(first)).toContainText("Bramble");
  await expect(main(second)).toContainText("Aster");
  const firstText = await visibleText(first);
  expect(firstText).toMatch(/Libero[\s\S]*Middle/);
  expect(firstText).not.toMatch(/Setter|Outside/);
  const secondText = await visibleText(second);
  expect(secondText).toMatch(/Setter[\s\S]*Outside/);
  expect(secondText).not.toMatch(/Libero|Middle/);

  // Someone who has not joined sees the names too.
  await visitor.goto(joinPath(session));
  await expect(heading(visitor, "Join this pickup session")).toBeVisible();
  await expect(main(visitor)).toContainText("Aster");
  await expect(main(visitor)).toContainText("Bramble");

  await host.goto(hostPath(session));
  const row = (name: string) =>
    host
      .getByRole("listitem")
      .or(host.getByRole("row"))
      .filter({ hasText: name })
      .first();
  await expect(row("Aster")).toContainText(/Libero[\s\S]*Middle/);
  await expect(row("Bramble")).toContainText(/Setter[\s\S]*Outside/);
});

test("PICK-7 the host can tell who is willing to be a sub", async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, first, second] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  const choices = { first: "Opposite", second: "Fill (any position)" };
  await join(first, session, { name: "Clover", ...choices, sub: true });
  await join(second, session, { name: "Dahlia", ...choices, sub: false });

  await host.goto(hostPath(session));
  const describe = async (name: string) => {
    const text = await host
      .getByRole("listitem")
      .or(host.getByRole("row"))
      .filter({ hasText: name })
      .first()
      .innerText();
    return text.replace(name, "").replace(/\d/g, "").trim();
  };
  expect(await describe("Clover")).toMatch(/\bsub/i);
  expect(await describe("Clover")).not.toBe(await describe("Dahlia"));
});

// Sends a request on without letting the browser keep any cookie from the reply.
async function fetchWithoutCookies(page: Page, route: Route) {
  const context = page.context();
  const before = await context.cookies();
  const response = await route.fetch();
  await context.clearCookies();
  await context.addCookies(before);
  return response;
}

// Joining may take more than one request, so each reply is lost in turn.
for (const lost of [1, 2]) {
  test(`PICK-8 joining again after reply ${lost} is lost doesn't add a second entry`, async ({
    page,
  }) => {
    const session = await createSession();
    await page.goto(joinPath(session));
    await fillForm(page, aster);
    await field(page, "I'm 18 or older").check();

    let sent = 0;
    await page.route("**" + joinPath(session), async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent += 1;
      if (sent !== lost) return route.fallback();
      await fetchWithoutCookies(page, route);
      await route.abort("connectionreset");
    });
    const joined = heading(page, "You're in");
    const problem = page.getByRole("alert").filter({ hasText: /connection/i });
    await button(page, "Join").click();
    await expect(joined.or(problem)).toBeVisible();
    if (await problem.isVisible()) {
      await expect(field(page, "Your name")).toHaveValue("Aster");
      await button(page, "Join").click();
    }

    await expect(joined).toBeVisible();
    await page.unroute("**" + joinPath(session));
    expect((await getAsHost(session)).players).toHaveLength(1);
    // The entry really belongs to this device.
    await button(page, "Remove my entry").click();
    await button(page, "Yes, remove me").click();
    await expect(heading(page, "Join this pickup session")).toBeVisible();
    expect((await getAsHost(session)).players).toEqual([]);
  });
}

test("PICK-8 a browser that refuses cookies is told why, and nobody is added", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await fillForm(page, aster);
  await field(page, "I'm 18 or older").check();
  await page.route("**" + joinPath(session), async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await fetchWithoutCookies(page, route);
    const headers = { ...response.headers() };
    delete headers["set-cookie"];
    await route.fulfill({ response, headers });
  });

  await button(page, "Join").click();
  await expect(page.getByRole("alert").filter({ hasText: /cookies/i })).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Aster");
  expect((await getAsHost(session)).players).toEqual([]);
});

test("PICK-8 a player can change their entry", { tag: "@quick" }, async ({ page }) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Change my entry").click();

  // The form starts from what they entered before.
  await expect(field(page, "Your name")).toHaveValue("Aster");
  await expect(field(page, "First choice").locator("option:checked")).toHaveText("Libero");
  await expect(field(page, "Second choice").locator("option:checked")).toHaveText("Middle");
  await expect(field(page, "I'm willing to be a sub")).toBeChecked();

  await fillForm(page, { name: "Aster Two", first: "Outside", second: "Opposite" });
  await expect(field(page, "I'm 18 or older")).toBeHidden();
  await button(page, "Save changes").click();

  await expect(heading(page, "You're in")).toBeVisible();
  await expect(button(page, "Save changes")).toBeHidden();
  await expect(main(page)).toContainText("Aster Two");
  expect((await getAsHost(session)).players).toEqual([
    {
      id: PLAYER_ID,
      name: "Aster Two",
      firstChoice: "outside",
      secondChoice: "opposite",
      willingToSub: false,
      placement: null,
    },
  ]);
});

test("PICK-8 a player can remove their entry after confirming, and join again", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, aster);

  await button(page, "Remove my entry").click();
  await expect(button(page, "Yes, remove me")).toBeVisible();
  expect((await getAsHost(session)).players).toHaveLength(1);

  await button(page, "Yes, remove me").click();
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  await expect(main(page)).not.toContainText("Aster");
  expect((await getAsHost(session)).players).toEqual([]);

  await join(page, session, bramble);
  expect((await getAsHost(session)).players).toHaveLength(1);
});

test("PICK-8 a player who comes back later on the same device still has their entry", async ({
  newPerson,
}) => {
  const session = await createSession();
  const before = await newPerson();
  await join(before, session, aster);
  const storageState = await before.context().storageState();
  // Closing the browser drops cookies that have no end date.
  storageState.cookies = storageState.cookies.filter(({ expires }) => expires > 0);
  await before.context().close();

  const after = await newPerson({ storageState });
  await after.goto(joinPath(session));
  await expect(heading(after, "You're in")).toBeVisible();
  await expect(main(after)).toContainText("Libero");
  await expect(button(after, "Change my entry")).toBeVisible();
});

test("PICK-8 a second device cannot change the first one's entry", async ({
  newPerson,
}) => {
  const session = await createSession();
  const [first, second] = await Promise.all([newPerson(), newPerson()]);
  await join(first, session, aster);

  await second.goto(joinPath(session));
  await expect(heading(second, "Join this pickup session")).toBeVisible();
  await expect(button(second, "Change my entry")).toHaveCount(0);
  await expect(button(second, "Remove my entry")).toHaveCount(0);

  // Even with the same name, it gets an entry of its own.
  await join(second, session, { ...bramble, name: "Aster" });
  await button(second, "Remove my entry").click();
  await button(second, "Yes, remove me").click();
  await expect(heading(second, "Join this pickup session")).toBeVisible();

  await first.reload();
  await expect(heading(first, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toEqual([
    {
      id: PLAYER_ID,
      name: "Aster",
      firstChoice: "libero",
      secondChoice: "middle",
      willingToSub: true,
      placement: null,
    },
  ]);
});

test("PICK-8 one device can be in two sessions", async ({ page }) => {
  const [one, two] = await Promise.all([createSession(), createSession()]);
  await join(page, one, aster);
  await join(page, two, bramble);
  await page.goto(joinPath(one));
  await expect(heading(page, "You're in")).toBeVisible();
  await expect(main(page)).toContainText("Aster");
  await page.goto(joinPath(two));
  await expect(heading(page, "You're in")).toBeVisible();
  await expect(main(page)).toContainText("Bramble");

  // Each session has its own token, so they can't be linked to one device.
  const tokens = (await page.context().cookies()).map(({ value }) => value);
  expect(tokens).toHaveLength(2);
  expect(tokens[0]).not.toBe(tokens[1]);
});

test("PICK-8 double taps, two tabs and going back never add a second entry", async ({
  page,
}) => {
  const session = await createSession();
  const otherTab = await page.context().newPage();
  await otherTab.goto(joinPath(session));

  await page.goto("/");
  await page.goto(joinPath(session));
  await fillForm(page, aster);
  await field(page, "I'm 18 or older").check();
  await button(page, "Join").dblclick();
  await expect(heading(page, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toHaveLength(1);

  await page.goBack();
  await page.goForward();
  await expect(heading(page, "You're in")).toBeVisible();

  // The other tab was opened before joining, so it still shows the empty form.
  await fillForm(otherTab, bramble);
  await field(otherTab, "I'm 18 or older").check();
  await button(otherTab, "Join").click();
  await expect(heading(otherTab, "You're in")).toBeVisible();
  const { players } = await getAsHost(session);
  expect(players.map(({ name }: Player) => name)).toEqual(["Bramble"]);
});

test("PICK-2 PICK-9 form mistakes are explained and nothing typed is lost", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await expect(field(page, "I'm 18 or older")).not.toBeChecked();

  await button(page, "Join").click();
  await expectFieldError(field(page, "Your name"));
  await expectFieldError(field(page, "First choice"));
  await expectFieldError(field(page, "I'm 18 or older"));

  await fillForm(page, { name: "Clover", first: "Middle", sub: true });
  await button(page, "Join").click();
  await expectFieldError(field(page, "Second choice"));
  await expectFieldError(field(page, "I'm 18 or older"));
  await expect(field(page, "Your name")).toHaveValue("Clover");
  await expect(field(page, "First choice").locator("option:checked")).toHaveText("Middle");
  await expect(field(page, "I'm willing to be a sub")).toBeChecked();
  expect((await getAsHost(session)).players).toEqual([]);

  // The same position twice is either not offered or explained.
  await field(page, "I'm 18 or older").check();
  const second = field(page, "Second choice");
  const duplicate = second.locator("option:enabled", { hasText: "Middle" });
  if ((await duplicate.count()) > 0) {
    await second.selectOption({ label: "Middle" });
    await button(page, "Join").click();
    await expectFieldError(second);
  }

  await second.selectOption({ label: "Setter" });
  await expect(field(page, "I'm 18 or older")).toBeChecked();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toEqual([
    {
      id: PLAYER_ID,
      name: "Clover",
      firstChoice: "middle",
      secondChoice: "setter",
      willingToSub: true,
      placement: null,
    },
  ]);
});

for (const [what, name] of [
  ["only spaces", "   "],
  ["41 characters", "q".repeat(41)],
]) {
  test(`PICK-2 a name of ${what} is explained and kept`, async ({ page }) => {
    const session = await createSession();
    await page.goto(joinPath(session));
    await fillForm(page, { ...bramble, name });
    await field(page, "I'm 18 or older").check();
    await button(page, "Join").click();
    await expectFieldError(field(page, "Your name"));
    await expect(field(page, "Your name")).toHaveValue(name);
    await expect(field(page, "Second choice").locator("option:checked")).toHaveText("Outside");
    expect((await getAsHost(session)).players).toEqual([]);
  });
}

test("PICK-2 Fill as a first choice hides the second choice", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  const options = await field(page, "First choice")
    .locator("option:enabled")
    .allInnerTexts();
  expect(options).toEqual(
    expect.arrayContaining([
      "Setter",
      "Outside",
      "Middle",
      "Opposite",
      "Libero",
      "Fill (any position)",
    ]),
  );

  // A second choice picked before switching to Fill must not get in the way.
  await fillForm(page, bramble);
  await field(page, "First choice").selectOption({ label: "Fill (any position)" });
  await expect(field(page, "Second choice")).toBeHidden();
  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toEqual([
    {
      id: PLAYER_ID,
      name: "Bramble",
      firstChoice: "fill",
      secondChoice: null,
      willingToSub: false,
      placement: null,
    },
  ]);
});

test("PICK-2 a name containing HTML is shown as plain text", async ({
  newPerson,
}) => {
  const name = `</script><b>Fen</b> & "Tib"`;
  const session = await createSession();
  const [player, visitor, host] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  await join(player, session, { ...bramble, name });
  await player.reload();
  await visitor.goto(joinPath(session));
  await host.goto(hostPath(session));
  for (const person of [player, visitor, host]) {
    await expect(main(person)).toContainText(name);
    await expect(person.locator("b", { hasText: "Fen" })).toHaveCount(0);
  }
});

test("QUAL-2 someone can join using only the keyboard", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));

  const tabTo = async (target: ReturnType<typeof field>) => {
    for (let presses = 0; presses < 12; presses += 1) {
      await page.keyboard.press("Tab");
      if (await target.evaluate((node) => node === document.activeElement)) return;
    }
    throw new Error("Pressing Tab never reached the next control");
  };
  await tabTo(field(page, "Your name"));
  await page.keyboard.type("Heather");
  await tabTo(field(page, "First choice"));
  await page.keyboard.type("Opp");
  await tabTo(field(page, "Second choice"));
  await page.keyboard.type("Lib");
  await tabTo(field(page, "I'm willing to be a sub"));
  await page.keyboard.press("Space");
  await tabTo(field(page, "I'm 18 or older"));
  await page.keyboard.press("Space");
  await tabTo(button(page, "Join"));
  await page.keyboard.press("Enter");

  await expect(heading(page, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toEqual([
    {
      id: PLAYER_ID,
      name: "Heather",
      firstChoice: "opposite",
      secondChoice: "libero",
      willingToSub: true,
      placement: null,
    },
  ]);
});
