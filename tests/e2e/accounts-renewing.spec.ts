// Forms that are sent with an old session, which src/proxy.ts renews first.
import { expect } from "@playwright/test";
import {
  adultField,
  expectProfile,
  expectSignedIn,
  expectSignedOut,
  expired,
  nameField,
  newAccount,
  openAccount,
  openProfile,
  putSession,
  readSession,
  saveButton,
  sessionCookies,
  signOutButton,
  SOON,
  storedName,
} from "./accounts";
import { withBreakableDatabase } from "./breaking";
import { test, told } from "./pickup";
import { accountsSettings } from "./sites";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

test("ACC-2 a name isn't lost when Supabase stops answering just after renewing the session", async ({
  page,
  context,
}, testInfo) => {
  const account = await newAccount();
  await putSession(context, account.session);
  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink, _address, beforeCalls) => {
      await openAccount(page, site);
      await nameField(page).fill("Juniper");
      await adultField(page).check();
      await putSession(context, expired(account.session));
      beforeCalls((name) => {
        if (!name.startsWith("token")) setLink("never answers");
      });

      await saveButton(page).click();
      await expect(
        told(page, "We can't reach our database right now. Please try again in a minute."),
      ).toBeVisible(SOON);
      await expect(nameField(page)).toHaveValue("Juniper");
      await expect(adultField(page)).toBeChecked();
      const renewed = await readSession(context);
      expect(renewed.refresh_token).not.toBe(account.session.refresh_token);

      beforeCalls(() => {});
      setLink("up");
      await saveButton(page).click();
      await expectSignedIn(page, "Juniper");
      expect(await storedName(account)).toBe("Juniper");
    },
    accountsSettings,
  );
});

test("ACC-1 signing out with an old session leaves no renewed one behind", async ({
  page,
  context,
}) => {
  const { session } = await newAccount("Marlowe");
  await putSession(context, session);
  await openProfile(page);
  await expectProfile(page, "Marlowe");
  await putSession(context, expired(session));
  await signOutButton(page).click();
  await expectSignedOut(page);
  expect(await sessionCookies(context)).toEqual([]);
  await page.reload();
  await expectSignedOut(page);
});
