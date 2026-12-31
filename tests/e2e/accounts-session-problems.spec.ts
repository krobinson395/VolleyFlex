// What accounts-session.spec.ts leaves out: a session that is over, and what someone can
// still do while Supabase doesn't answer.
import { expect } from "@playwright/test";
import {
  adultField,
  expectProfile,
  expectSignedIn,
  expectSignedOut,
  expired,
  goToGoogle,
  googleButton,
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
import { accountsSettings, accountsSite } from "./sites";
import { askToDeleteAccount, expectDeleted, wordField } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

const UNREACHABLE = "We can't reach our database right now. Please try again in a minute.";

test("ACC-1 a session that is over leaves no cookies behind", async ({ page, context }) => {
  const { session } = await newAccount("Marlowe");
  await putSession(context, expired({ ...session, refresh_token: "wrong-token" }));
  await openAccount(page, accountsSite);
  await expectSignedOut(page);
  expect(await sessionCookies(context)).toEqual([]);
});

test("ACC-1 ACC-2 ACC-4 saving, deleting, signing in and out and coming back from Google don't wait for long", async ({
  newPerson,
}, testInfo) => {
  test.slow();
  const [saving, leaving, returning, entering, deleting] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  const [starting, finished, aster] = await Promise.all([
    newAccount(),
    newAccount("Marlowe"),
    newAccount("Aster"),
  ]);
  await putSession(saving.context(), starting.session);
  await putSession(leaving.context(), finished.session);
  await goToGoogle(returning);

  const log = await withBreakableDatabase(
    saving,
    testInfo.parallelIndex,
    async (site, setLink, address, beforeCalls) => {
      await openAccount(saving, site);
      await nameField(saving).fill("Juniper");
      await adultField(saving).check();
      await openProfile(leaving, site);
      await expectProfile(leaving, "Marlowe");
      // Signing out would first renew this one.
      await putSession(leaving.context(), expired(finished.session));

      // Supabase renews the session, and only then goes wrong.
      await putSession(saving.context(), expired(starting.session));
      await nameField(saving).fill("answers-500");
      await saveButton(saving).click();
      await expect(told(saving, UNREACHABLE)).toBeVisible();
      await expect(nameField(saving)).toHaveValue("answers-500");
      await expect(adultField(saving)).toBeChecked();
      const renewed = await readSession(saving.context());
      expect(renewed.refresh_token).not.toBe(starting.session.refresh_token);
      await nameField(saving).fill("Juniper");
      const cookies = await sessionCookies(saving.context());

      // An old session turns up after the page was opened, and renewing it takes all the time.
      await openAccount(entering, site);
      await expectSignedOut(entering);
      await putSession(entering.context(), expired(finished.session));

      await putSession(deleting.context(), aster.session);
      await openProfile(deleting, site);
      const sendDeletion = await askToDeleteAccount(deleting);
      await expect(sendDeletion).toBeEnabled();

      setLink("down");
      const job = await saving.request.get(`${site}/api/delete-unfinished-sign-ups`);
      expect.soft(job.status(), "the daily job's address").toBe(500);
      expect.soft(job.headers()["cache-control"]).toContain("no-store");
      expect(await job.text()).not.toContain(address);

      setLink("never answers");
      const back = await returning.context().newPage();
      await Promise.all([
        saveButton(saving)
          .click()
          .then(() => expect(told(saving, UNREACHABLE)).toBeVisible(SOON)),
        signOutButton(leaving)
          .click()
          .then(() => expect(signOutButton(leaving)).toHaveCount(0, SOON)),
        googleButton(entering)
          .click()
          .then(() => expect(told(entering, UNREACHABLE)).toBeVisible(SOON)),
        sendDeletion
          .click()
          .then(() => expect(told(deleting, UNREACHABLE)).toBeVisible(SOON)),
        back.goto(`${site}/account/callback?code=8a0df8da-8b20-418f-85d9-d22dd4894f03`, SOON),
      ]);

      await expect(nameField(saving)).toHaveValue("Juniper");
      await expect(adultField(saving)).toBeChecked();
      expect(await sessionCookies(saving.context())).toEqual(cookies);
      await expectSignedOut(leaving);
      expect(await sessionCookies(leaving.context())).toEqual([]);
      expect(entering.url()).toBe(`${site}/account`);
      expect(new URL(back.url()).pathname).toBe("/account");
      await expect(back.getByText(UNREACHABLE)).toBeVisible();
      await expectSignedOut(back);

      setLink("up");
      await saveButton(saving).click();
      await expectSignedIn(saving, "Juniper");
      expect(await storedName(starting)).toBe("Juniper");

      await expect(wordField(deleting)).toHaveValue("delete");
      expect(await storedName(aster)).toBe("Aster");
      expect(await sessionCookies(deleting.context())).not.toEqual([]);
      // Nothing about signing in or out works after that.
      beforeCalls((name) => {
        if (name === "delete_my_account") setLink("sign-in is down");
      });
      await sendDeletion.click();
      await expectDeleted(deleting);
      expect(await sessionCookies(deleting.context())).toEqual([]);
    },
    accountsSettings,
  );
  expect(log).toContain("Accounts: Supabase took too long");
  expect(log).not.toMatch(/Juniper|Marlowe|Aster|8a0df8da|@example\.com|eyJ/);
});
