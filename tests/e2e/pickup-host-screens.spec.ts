// How the host's tools look, and using them with only a keyboard: QUAL-1, QUAL-2.
import { expect, type Page } from "@playwright/test";
import {
  addByHost,
  button,
  createSession,
  expectFitsLargeText,
  expectFocusKept,
  expectScreenPasses,
  field,
  getAsHost,
  hostPageWorks,
  hostPath,
  removeByHost,
  startChanging,
  tabTo,
  test,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

// 40 characters with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";

for (const colorScheme of ["light", "dark"] as const) {
  const checkIn = (page: Page) => async (screen: string) => {
    await expectScreenPasses(page, colorScheme, screen);
    // Colors make no difference to this one.
    if (colorScheme === "light") await expectFitsLargeText(page, screen);
  };

  test(`QUAL-1 QUAL-2 the host's other tools fit and are readable in ${colorScheme} mode`, { tag: colorScheme === "light" ? "@wide" : [] }, async ({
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

}

test("QUAL-2 the host can add players and close to new ones using only the keyboard", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await hostPageWorks(page);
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
    // It can't be set for the first half second after someone has been added.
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
