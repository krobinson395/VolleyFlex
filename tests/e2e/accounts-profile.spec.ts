// Signing up on the dashboard, and what someone does on "Your account" after that. How
// deleting the account goes is in accounts-deleting.spec.ts.
import { expect } from "@playwright/test";
import {
  adultField,
  expectProfile,
  expectSignedOut,
  expired,
  nameField,
  newAccount,
  openAccount,
  openProfile,
  putSession,
  saveButton,
  saveName,
  sessionCookies,
  signInAgain,
  signOutButton,
  storedName,
} from "./accounts";
import { button, expectFieldError, main, runAsOwner, test } from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite });

test("ACC-2 a name and the tick are needed first, and nothing typed is lost", async ({
  page,
  context,
}) => {
  const account = await newAccount();
  await putSession(context, account.session);
  await openAccount(page);
  await expect(nameField(page)).toHaveValue("");

  await saveButton(page).click();
  await expectFieldError(nameField(page));
  await expectFieldError(adultField(page));

  await nameField(page).fill("Marlowe");
  await saveButton(page).click();
  await expectFieldError(adultField(page));
  await expect(nameField(page)).toHaveValue("Marlowe");

  await adultField(page).check();
  for (const name of ["q".repeat(41), "..."]) {
    await nameField(page).fill(name);
    await saveButton(page).click();
    await expectFieldError(nameField(page));
    await expect(nameField(page)).toHaveValue(name);
    await expect(adultField(page)).toBeChecked();
  }
  expect(await storedName(account)).toBe("");

  await saveName(page, "Marlowe");
  expect(await storedName(account)).toBe("Marlowe");
});

test("ACC-2 QUAL-3 a form only saves for the account it was opened for", async ({
  page,
  context,
}) => {
  const [starting, finished, newcomer] = await Promise.all([
    newAccount(),
    newAccount("Bramble"),
    newAccount(),
  ]);
  const stored = () =>
    runAsOwner(
      `select user_id, display_name, confirmed_adult_at, created_at from public.profiles
       where user_id in ('${starting.id}', '${finished.id}', '${newcomer.id}')`,
    );
  const before = await stored();
  expect(before).toMatch(/^[^\n]*Bramble[^\n]*$/);

  for (const goesBack of [false, true]) {
    for (const someoneElse of [finished, newcomer]) {
      const who = someoneElse.displayName ? "someone with a name" : "someone without a name";
      await test.step(`${who} signs in${goesBack ? ", then Back" : ""}`, async () => {
        await putSession(context, starting.session);
        await openAccount(page);
        await nameField(page).fill("Marlowe");
        await adultField(page).check();
        if (goesBack) {
          await page.getByRole("link", { name: "VolleyFlex", exact: true }).click();
          await expect(button(page, "Start a pickup session")).toBeVisible();
        }
        // As in another tab, which shares its cookies.
        await putSession(context, someoneElse.session);
        if (goesBack) {
          // The page is loaded again, for whoever is signed in now. The browser may fill in
          // the name that was typed before, but never the tick.
          await page.goBack();
          if (someoneElse === finished) await expect(main(page)).toContainText("Create a team");
          await expect(nameField(page)).toHaveCount(someoneElse === finished ? 0 : 1);
          if (someoneElse === newcomer) {
            await expect(saveButton(page)).toBeEnabled();
            await expect(adultField(page)).not.toBeChecked();
          }
          expect(await stored()).toBe(before);
          return;
        }
        await expect(nameField(page)).toHaveValue("Marlowe");
        await saveButton(page).click();
        await expect(
          page.getByText(
            "Someone else has signed in since you opened this page, so nothing was saved.",
          ),
        ).toBeVisible();
        await expect(
          main(page).getByRole("link", { name: "Open your dashboard", exact: true }),
        ).toHaveAttribute("href", "/account");
        expect(await stored()).toBe(before);
      });
    }
  }
});

test("ACC-1 signing out ends the session on this device and not on another one", async ({
  page,
  context,
  newPerson,
}) => {
  const account = await newAccount("Marlowe");
  const other = await newPerson();
  const otherSession = await signInAgain(account);
  await putSession(context, account.session);
  await page.goto("/");
  await openProfile(page);
  await expectProfile(page, "Marlowe");
  await signOutButton(page).click();
  await expectSignedOut(page);
  expect(await sessionCookies(context)).toEqual([]);

  // Someone else who uses this browser can't go back to it.
  await page.goto("/");
  await page.goBack();
  await expectSignedOut(page);
  await expect(main(page)).not.toContainText("Marlowe");

  // The session itself is over, not only forgotten. An expired one shows that, because
  // it needs an answer from Supabase.
  await putSession(context, expired(account.session));
  await openAccount(page);
  await expectSignedOut(page);
  await putSession(other.context(), expired(otherSession));
  await openProfile(other);
  await expectProfile(other, "Marlowe");
});
