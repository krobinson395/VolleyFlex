// How the host's tools look, and using them with only a keyboard: QUAL-1, QUAL-2.
import { expect, type Page } from "@playwright/test";
import {
  addByHost,
  addPlayers,
  button,
  comeBack,
  createSession,
  expectFitsLargeText,
  expectFocusKept,
  expectScreenPasses,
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
  setOpen,
  startAdding,
  startChanging,
  tabTo,
  test,
  told,
  type Player,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

// 40 characters with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";
const long: Player = { name: longName, first: "Opposite", second: "Fill (any position)", sub: true };

for (const colorScheme of ["light", "dark"] as const) {
  const checkIn = (page: Page) => async (screen: string) => {
    await expectScreenPasses(page, colorScheme, screen);
    // Colors make no difference to this one.
    if (colorScheme === "light") await expectFitsLargeText(page, screen);
  };

  test(`QUAL-1 QUAL-2 adding players fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const check = checkIn(page);
    const session = await createSession();
    await page.goto(hostPath(session));
    await expect(field(page, "Host link")).toHaveValue(/^http/);

    await button(page, "Add a player").click();
    await expect(field(page, "Name")).toBeVisible();
    await check("The form for adding someone");
    await button(page, "Add player").click();
    await expect(field(page, "Name")).toHaveAttribute("aria-invalid", "true");
    await check("The form for adding someone, with mistakes");
    await fillHostForm(hostForm(page, "add"), long);
    await field(page, "They're 18 or older").check();
    await button(page, "Add player").click();
    await expect(page.getByText(`${longName} added.`)).toBeVisible();
    await check("The form after adding someone");

    await addPlayers(session, 40);
    await page.reload();
    await startAdding(page, long);
    await addPlayers(session, 41);
    await button(page, "Add player").click();
    await expect(told(page, /full/i)).toBeVisible();
    await check("The form for adding someone to a full session");
    await page.reload();
    await expect(page.getByText("This session is full.")).toBeVisible();
    await check("The host page of a full session");
  });

  test(`QUAL-1 QUAL-2 the host's other tools fit and are readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const check = checkIn(page);
    const session = await createSession();
    await addByHost(session, longName, "opposite", "fill", true);
    await page.goto(hostPath(session));
    await button(page, "Close to new players").click();
    await expect(page.getByText("Closed to new players.")).toBeVisible();
    await check("The host page while closed to new players");

    await startChanging(page, 1);
    await expect(field(page, "Name")).toHaveValue(longName);
    await check("The form for changing a player");
    await button(page, "Remove player").click();
    await expect(page.getByText(`Remove ${longName}?`)).toBeVisible();
    await check("The question before removing a player");

    await page.reload();
    await startChanging(page, 1);
    await field(page, "Name").fill("Typed");
    await removeByHost(session, longName);
    await button(page, "Save changes").click();
    await expect(page.getByText(`${longName} isn't in this session anymore.`)).toBeVisible();
    await check("The form for a player who is gone");
  });

  test(`QUAL-1 QUAL-2 the join page fits and is readable when closed to new players in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const [player, typing] = await Promise.all([
      newPerson({ colorScheme }),
      newPerson({ colorScheme }),
    ]);
    const check = (page: Page, screen: string) => checkIn(page)(screen);
    const session = await createSession();
    await addByHost(session, longName);
    await join(player, session, { ...long, name: "Aster" });
    await typing.goto(joinPath(session));
    await fillForm(typing, long);

    await removeByHost(session, "Aster");
    await comeBack(player);
    await expect(player.getByText("If that's a mistake, ask the host.")).toBeVisible();
    await check(player, "The form after being removed");

    await setOpen(session, false);
    await comeBack(player);
    await expect(heading(player, "This session is closed to new players")).toBeVisible();
    await check(player, "The page after being removed, while closed to new players");
    await comeBack(typing);
    await expect(told(typing, /closed to new players/i)).toBeVisible();
    await check(typing, "A started form while closed to new players");
    await player.reload();
    await expect(heading(player, "This session is closed to new players")).toBeVisible();
    await check(player, "The page while closed to new players");
  });
}

test("QUAL-2 the host can add players and close to new ones using only the keyboard", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await expect(field(page, "Host link")).toHaveValue(/^http/);
  await tabTo(page, button(page, "Close to new players"));
  await page.keyboard.press("Enter");
  await expect(button(page, "Open to new players")).toBeVisible();
  await expectFocusKept(page);

  await tabTo(page, button(page, "Add a player"));
  await page.keyboard.press("Enter");
  await expect(field(page, "Name")).toBeVisible();
  await expectFocusKept(page);
  // Two in a row, without going back to the start of the form.
  for (const name of ["Marlowe", "Nettle"]) {
    await tabTo(page, field(page, "Name"));
    await page.keyboard.type(name);
    await tabTo(page, field(page, "First choice"));
    await page.keyboard.type("Opp");
    await tabTo(page, field(page, "Second choice"));
    await page.keyboard.type("Lib");
    await tabTo(page, field(page, "Willing to be a sub"));
    await page.keyboard.press("Space");
    await tabTo(page, field(page, "They're 18 or older"));
    // It can't be set for the first second after someone has been added.
    await expect(field(page, "They're 18 or older")).toBeEnabled();
    await page.keyboard.press("Space");
    await tabTo(page, button(page, "Add player"));
    await page.keyboard.press("Enter");
    await expect(page.getByText(`${name} added.`)).toBeVisible();
    await expect(field(page, "Name")).toBeFocused();
  }
  await tabTo(page, button(page, "Done"));
  await page.keyboard.press("Enter");
  await expect(field(page, "Name")).toHaveCount(0);
  await expectFocusKept(page);
  const added = { firstChoice: "opposite", secondChoice: "libero", willingToSub: true };
  expect((await getAsHost(session)).players).toMatchObject([
    { name: "Marlowe", ...added },
    { name: "Nettle", ...added },
  ]);
});

test("QUAL-2 the host can change and remove players using only the keyboard", async ({ page }) => {
  const session = await createSession();
  await addByHost(session, "Marlowe");
  await addByHost(session, "Nettle");
  await page.goto(hostPath(session));
  await expect(field(page, "Host link")).toHaveValue(/^http/);
  const change = hostList(page).nth(0).getByRole("button", { name: "Change", exact: true });
  await tabTo(page, change);
  await page.keyboard.press("Enter");
  await expect(button(page, "Save changes")).toBeVisible();
  await expectFocusKept(page);
  await tabTo(page, button(page, "Cancel"));
  await page.keyboard.press("Enter");
  await expect(button(page, "Save changes")).toHaveCount(0);
  await expectFocusKept(page);

  await tabTo(page, change);
  await page.keyboard.press("Enter");
  await tabTo(page, field(page, "Name"));
  await page.keyboard.press("End");
  await page.keyboard.type(" B");
  await tabTo(page, button(page, "Save changes"));
  await page.keyboard.press("Enter");
  await expect(hostList(page).nth(0)).toContainText("Marlowe B");
  await expectFocusKept(page);

  await tabTo(page, change);
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Remove player"));
  await page.keyboard.press("Enter");
  await expect(button(page, "Yes, remove")).toBeVisible();
  await expectFocusKept(page);
  await tabTo(page, button(page, "Keep player"));
  await page.keyboard.press("Enter");
  await expect(button(page, "Yes, remove")).toHaveCount(0);
  await expectFocusKept(page);
  await expect(main(page)).toContainText("Players (2)");

  await page.reload();
  await expect(field(page, "Host link")).toHaveValue(/^http/);
  await tabTo(page, change);
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Remove player"));
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Yes, remove"));
  // It does nothing for the first second.
  await expect(button(page, "Yes, remove")).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(heading(page, "Players (1)")).toBeVisible();
  await expectFocusKept(page);
  expect((await getAsHost(session)).players).toMatchObject([{ name: "Nettle" }]);
});

test("QUAL-2 a player the host removed keeps a place on the page", async ({ page }) => {
  const session = await createSession();
  await join(page, session, { name: "Aster", first: "Setter", second: "Libero" });
  await button(page, "Change my entry").focus();
  await removeByHost(session, "Aster");
  await comeBack(page);
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  await expectFocusKept(page);
});
