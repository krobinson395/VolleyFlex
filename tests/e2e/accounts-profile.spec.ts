// What someone does on /account once they are signed in.
import { expect } from "@playwright/test";
import {
  adultField,
  expectSignedIn,
  expectSignedOut,
  expired,
  nameField,
  newAccount,
  openAccount,
  putSession,
  saveButton,
  saveName,
  sessionCookies,
  signInAgain,
  signOut,
  signOutButton,
  startChangingName,
  storedName,
} from "./accounts";
import { openWithClock } from "./breaking";
import {
  button,
  expectFieldError,
  main,
  runAsOwner,
  settle,
  tabTo,
  test,
} from "./pickup";
import { accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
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

test("ACC-2 a name can be changed, and a refused change keeps the old one", async ({
  page,
  context,
}) => {
  const account = await newAccount("Marlowe");
  await putSession(context, account.session);
  await openAccount(page);
  await expectSignedIn(page, "Marlowe");

  await startChangingName(page);
  await nameField(page).fill("...");
  await saveButton(page).click();
  await expectFieldError(nameField(page));
  await expect(nameField(page)).toHaveValue("...");
  await expect(adultField(page)).toHaveCount(0);
  expect(await storedName(account)).toBe("Marlowe");

  await saveName(page, "<i>Juniper</i>");
  await page.reload();
  await expectSignedIn(page, "<i>Juniper</i>");
  expect(await storedName(account)).toBe("<i>Juniper</i>");
});

for (const end of ["in another tab", "by Supabase"]) {
  test(`ACC-2 a name isn't lost or saved when the session is ended ${end} before it is sent`, async ({
    page,
    context,
  }) => {
    const account = await newAccount();
    await putSession(context, account.session);
    await openAccount(page);
    await nameField(page).fill("Marlowe");
    await adultField(page).check();

    if (end === "by Supabase") {
      // The cookies are still there, but the session can't be renewed.
      await putSession(context, expired({ ...account.session, refresh_token: "wrong-token" }));
    } else {
      // Someone can also sign out before they have a name.
      const otherTab = await context.newPage();
      await openAccount(otherTab);
      await expect(nameField(otherTab)).toBeVisible();
      await signOutButton(otherTab).click();
      await expectSignedOut(otherTab);
    }

    await saveButton(page).click();
    await expect(
      page.getByText("You're not signed in anymore. Sign in again, then save."),
    ).toBeVisible();
    await expect(main(page).locator('a[href="/account"]')).toBeVisible();
    await expect(nameField(page)).toHaveValue("Marlowe");
    await expect(adultField(page)).toBeChecked();
    expect(await storedName(account)).toBe("");
  });
}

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
        if (goesBack) await page.goBack();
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

test("ACC-2 a double tap on Save or Cancel does only that, and doesn't sign out", async ({ newPerson }) => {
  await Promise.all(
    ([["Save", 200], ["Save", 350], ["Cancel", 200]] as const).map(async ([name, gap]) => {
      const page = await newPerson({ hasTouch: true, isMobile: true });
      const account = await newAccount("Marlowe");
      await putSession(page.context(), account.session);
      await openWithClock(page, "/account", signOutButton(page));
      const signOutBox = (await signOutButton(page).boundingBox())!;
      await startChangingName(page);
      await nameField(page).fill("Juniper");
      const box = (await button(page, name).boundingBox())!;
      // The middle of the part where "Sign out" will be once the form is gone.
      const middle = (from: "x" | "y", size: "width" | "height") =>
        (Math.max(box[from], signOutBox[from]) +
          Math.min(box[from] + box[size], signOutBox[from] + signOutBox[size])) /
        2;
      const x = middle("x", "width");
      const y = middle("y", "height");
      let sent = 0;
      page.on("request", (request) => (sent += Number(request.method() === "POST")));
      await page.touchscreen.tap(x, y);
      // How fast someone taps, and not a wait for the page. The page's clock moves just as
      // far, so that a slow computer can't make the second tap late.
      await page.waitForTimeout(gap);
      await page.clock.runFor(gap);
      await page.touchscreen.tap(x, y);

      await expect(nameField(page)).toHaveCount(0);
      await settle(page);
      expect(sent, `forms sent by ${name}, taps ${gap} ms apart`).toBe(name === "Save" ? 1 : 0);
      const displayName = name === "Save" ? "Juniper" : "Marlowe";
      await expectSignedIn(page, displayName);
      expect(await storedName(account)).toBe(displayName);
      await page.clock.runFor(1000);
      await signOut(page, "tap");
    }),
  );
});

test("QUAL-2 signing up works with the keyboard alone, and focus isn't lost", async ({
  page,
  context,
}) => {
  await putSession(context, (await newAccount()).session);
  await openAccount(page);
  await tabTo(page, nameField(page));
  await page.keyboard.type("Marlowe");
  await tabTo(page, adultField(page));
  await page.keyboard.press("Space");
  await tabTo(page, saveButton(page));
  await page.keyboard.press("Enter");
  await expectSignedIn(page, "Marlowe");
  await expect(page.locator("body")).not.toBeFocused();
  await tabTo(page, signOutButton(page));
  await signOut(page, "Enter");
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
  await openAccount(page);
  await expectSignedIn(page, "Marlowe");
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
  await openAccount(other);
  await expectSignedIn(other, "Marlowe");
});
