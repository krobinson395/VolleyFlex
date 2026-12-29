import { expect } from "@playwright/test";
import {
  addPlayers,
  button,
  createSession,
  expectScreenPasses,
  field,
  fillForm,
  heading,
  hostPath,
  joinPath,
  main,
  saveEntry,
  test,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

// 40 characters with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";

test("QUAL-1 QUAL-2 every page fits with text at twice the normal size", async ({
  page,
}) => {
  const session = await createSession();
  await saveEntry(session, "long", longName, "opposite", "fill", true);
  for (const [path, title] of [
    ["/", "VolleyFlex"],
    [joinPath(session), "Join this pickup session"],
    [hostPath(session), "Your pickup session"],
    ["/pickup/wrong-code", "This session isn't available"],
  ]) {
    await page.goto(path);
    await page.addStyleTag({ content: "html { font-size: 200% }" });
    const shown = heading(page, title);
    await expect(shown).toBeVisible();
    const { overflow, right, width } = await shown.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const root = document.documentElement;
      return {
        overflow: root.scrollWidth - root.clientWidth,
        right: range.getBoundingClientRect().right,
        width: root.clientWidth,
      };
    });
    expect.soft(overflow, `${path} scrolls sideways by`).toBe(0);
    expect.soft(right, `${path} heading ends before the edge`).toBeLessThan(width);
  }
});

test("PICK-2 a name with stacked accent marks doesn't draw over other names", async ({
  page,
}) => {
  for (const pathOf of [joinPath, hostPath]) {
    // A new session each time, so the first picture has no stacked marks in it.
    const session = await createSession();
    const path = pathOf(session);
    await saveEntry(session, "first", "Juniper");
    const others = main(page).getByRole("listitem").filter({ hasText: "Juniper" });
    await page.goto(path);
    const before = await others.screenshot();
    await saveEntry(session, "marks", "Z" + "\u0301\u0302\u0308".repeat(12));
    await page.reload();
    await expect(main(page).getByRole("listitem").filter({ hasText: "Z" })).not.toHaveCount(0);
    expect((await others.screenshot()).equals(before), path).toBe(true);
  }
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`QUAL-1 QUAL-2 joining screens fit and are accessible in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const check = (screen: string) => expectScreenPasses(page, colorScheme, screen);
    const session = await createSession();

    await page.goto(joinPath(session));
    await expect(heading(page, "Join this pickup session")).toBeVisible();
    await check("The form in an empty session");

    await saveEntry(session, "other", `${longName.slice(0, 32)}<i>Q</i>`);
    await page.reload();
    await expect(main(page)).toContainText("<i>Q</i>");
    await check("The form with names below it");

    await button(page, "Join").click();
    await expect(field(page, "Your name")).toHaveAttribute("aria-invalid", "true");
    await check("The form with mistakes");

    await fillForm(page, { name: longName, first: "Fill (any position)" });
    await field(page, "I'm 18 or older").check();
    await expect(field(page, "Second choice")).toBeHidden();
    await check("The form with Fill chosen");

    await button(page, "Join").click();
    await expect(heading(page, "You're in")).toBeVisible();
    await expect(main(page)).toContainText(longName);
    await check("The page after joining");

    await button(page, "Change my entry").click();
    await expect(button(page, "Save changes")).toBeVisible();
    await check("The form for changing an entry");

    await page.reload();
    await button(page, "Remove my entry").click();
    await expect(button(page, "Yes, remove me")).toBeVisible();
    await check("The question before removing an entry");
  });

  test(`QUAL-1 QUAL-2 host, full and unavailable screens fit and are accessible in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const check = (screen: string) => expectScreenPasses(page, colorScheme, screen);
    const session = await createSession();

    await page.goto(hostPath(session));
    await expect(heading(page, "Your pickup session")).toBeVisible();
    await check("The host page with no players");

    await saveEntry(session, "long", longName, "opposite", "middle", true);
    await addPlayers(session, 41);
    await page.reload();
    await expect(main(page)).toContainText(longName);
    await check("The host page with 42 players");

    await page.goto(joinPath(session));
    await expect(page.locator("body")).toContainText("This session is full");
    await check("The page for a full session");

    await page.goto("/pickup/wrong-code");
    await expect(page.locator("body")).toContainText("This session isn't available");
    await check("The page for a wrong link");
  });
}
