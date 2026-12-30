import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const startButton = (page: Page) =>
  page.getByRole("button", { name: "Start a pickup session", exact: true });

test("home page says what VolleyFlex is", { tag: "@quick" }, async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("VolleyFlex");
  await expect(
    page.getByRole("heading", { level: 1, name: "VolleyFlex" }),
  ).toBeVisible();
});

test("PICK-1 home page offers to start a pickup session", async ({ page }) => {
  await page.goto("/");
  await expect(startButton(page)).toBeVisible();
});

test("QUAL-1 home page does not scroll sideways", async ({ page }) => {
  await page.goto("/");
  await expect(startButton(page)).toBeVisible();
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

const backgrounds = {
  light: "rgb(255, 255, 255)",
  dark: "rgb(15, 23, 42)",
} as const;

for (const colorScheme of ["light", "dark"] as const) {
  test(`QUAL-2 home page passes accessibility checks in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await expect(startButton(page)).toBeVisible();
    // Proves the stylesheet loaded, since unstyled text would pass the scan below.
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      backgrounds[colorScheme],
    );
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations).toEqual([]);
  });
}
