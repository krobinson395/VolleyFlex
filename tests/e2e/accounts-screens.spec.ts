// How /account looks in each of its states, at both sizes.
import { expect } from "@playwright/test";
import {
  expectSignedIn,
  expectSignedOut,
  nameField,
  newAccount,
  NOT_SIGNED_IN,
  openAccount,
  putSession,
  saveButton,
  startChangingName,
} from "./accounts";
import { expectFieldError, expectFitsLargeText, expectScreenPasses, test } from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite });

// 40 characters with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";

for (const colorScheme of ["light", "dark"] as const) {
  test(`QUAL-1 QUAL-2 the account page fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    await page.clock.install();
    const [starting, finished] = await Promise.all([newAccount(), newAccount(longName)]);
    const check = async (screen: string) => {
      // Contrast doesn't count for what looks disabled, so this waits until nothing does.
      await page.clock.runFor(1000);
      await expect(page).toHaveTitle(/\S \| VolleyFlex$/);
      await expect(page.locator("title")).toHaveCount(1);
      await expectScreenPasses(page, colorScheme, screen);
      // Colors make no difference to this one.
      if (colorScheme === "light") await expectFitsLargeText(page, screen);
    };

    await page.goto("/");
    await expect(page.getByRole("link", { name: "Your account", exact: true })).toBeVisible();
    await expectScreenPasses(page, colorScheme, "The home page with accounts on");
    if (colorScheme === "light") await expectFitsLargeText(page, "The home page with accounts on");

    await page.goto("/account/callback");
    await expect(page.getByText(NOT_SIGNED_IN, { exact: true })).toBeVisible();
    await expectSignedOut(page);
    await check("The page after a sign-in that failed");

    await putSession(page.context(), starting.session);
    await openAccount(page);
    await expect(nameField(page)).toBeVisible();
    await check("The form for signing up");
    await saveButton(page).click();
    await expectFieldError(nameField(page));
    await check("The form for signing up with mistakes");

    await putSession(page.context(), finished.session);
    await openAccount(page);
    await expectSignedIn(page, longName);
    await check("The page with a name");
    await startChangingName(page);
    await check("The form for changing the name");
  });
}
