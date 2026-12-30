// Signing in with Google, and the way back. The tests never reach Google: they check
// the address the button leads to, and then act as Supabase after Google's answer.
import { expect } from "@playwright/test";
import {
  adultField,
  expectSignedIn,
  expectSignedOut,
  flowIdOf,
  goToGoogle,
  GOOGLE_NAME,
  googleButton,
  nameField,
  newAccount,
  NOT_SIGNED_IN,
  openAccount,
  returnFromGoogle,
  saveName,
  sessionCookies,
  signOut,
  storedName,
} from "./accounts";
import { main, pageSource, runAsOwner, test } from "./pickup";
import { accountsSettings, accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite });

const TURN_ON_SCRIPTS = "Turn on JavaScript to use this page.";

test("ACC-1 ACC-2 someone signs in with Google, gives a name and signs out", { tag: "@quick" }, async ({
  page,
  context,
}) => {
  const [google, account] = await Promise.all([goToGoogle(page), newAccount()]);
  const back = await context.newPage();
  await back.goto(await returnFromGoogle(google, account));
  await expect(back).toHaveURL(`${accountsSite}/account`);

  await expect(nameField(back)).toHaveValue("");
  await expect(adultField(back)).not.toBeChecked();
  await expect(googleButton(back)).toHaveCount(0);
  expect(await pageSource(context, "/account")).not.toContain(GOOGLE_NAME);
  await saveName(back, "Marlowe");
  expect(await storedName(account)).toBe("Marlowe");

  await signOut(back);
  expect(await sessionCookies(context)).toEqual([]);
});

test("ACC-1 the button leads to Google with PKCE, our own return address and no extra permissions", async ({
  page,
}) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: "Your account", exact: true });
  const [account, policy] = await Promise.all([
    link.boundingBox({ timeout: 5000 }),
    page.getByRole("link", { name: "Privacy policy", exact: true }).boundingBox(),
  ]);
  const gap = Math.max(account!.y - (policy!.y + policy!.height), policy!.y - (account!.y + account!.height));
  expect(gap, "pixels between the links").toBeLessThan(40);
  await link.click();
  await expect(page).toHaveURL(`${accountsSite}/account`);
  await expectSignedOut(page);
  await expect(main(page)).toContainText(
    "An account is for teams that play a season together. You don't need one for pickup.",
  );
  await expect(main(page)).not.toContainText(TURN_ON_SCRIPTS, { useInnerText: true });
  await expect(main(page)).toContainText(
    "Google will show an address that ends in supabase.co. That's the service we use for signing in.",
  );
  await expect(main(page)).not.toContainText(NOT_SIGNED_IN);

  const addresses: string[] = [];
  page.on("request", (request) => addresses.push(request.url()));
  const google = await goToGoogle(page);
  expect(google.origin).toBe("https://accounts.google.com");
  expect(google.searchParams.get("client_id")).toBe("made-up-id.apps.googleusercontent.com");
  expect(google.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:54321/auth/v1/callback");
  const scopes = google.searchParams.get("scope")!.split(" ");
  expect(["openid", "email", "profile"]).toEqual(expect.arrayContaining(scopes));
  // Phones and computers are shared, so people always choose their account.
  expect(google.searchParams.get("prompt")).toBe("select_account");
  // This would let us act for them at Google later.
  expect(google.searchParams.get("access_type") ?? "online").toBe("online");
  expect(addresses.join("\n")).not.toContain(accountsSettings.SUPABASE_PUBLISHABLE_KEY);

  // What Supabase keeps until the person is back.
  const flow = await runAsOwner(
    `select code_challenge_method, length(code_challenge), referrer
     from auth.flow_state where id = '${flowIdOf(google)}'`,
  );
  expect(flow).toBe(`s256|43|${accountsSite}/account/callback`);
});

test("ACC-1 without scripts, the account page says to turn them on", async ({ newPerson }) => {
  const page = await newPerson({ javaScriptEnabled: false });
  await openAccount(page);
  await expect(main(page)).toContainText(TURN_ON_SCRIPTS, { useInnerText: true });
});

test("ACC-1 a cancelled sign-in and wrong codes end on /account with a message", async ({
  page,
  context,
}) => {
  for (const query of [
    "",
    "?code=",
    "?code=wrong-code",
    "?code=8a0df8da-8b20-418f-85d9-d22dd4894f03",
    `?code=${"q".repeat(1000)}`,
    "?code=fen%00tib",
    "?error=access_denied&error_code=access_denied&error_description=Call+Fen+at+555+0100",
  ]) {
    await test.step(query || "nothing", async () => {
      const response = await page.goto(`/account/callback${query}`);
      expect(response?.status()).toBe(200);
      expect(new URL(page.url()).pathname).toBe("/account");
      await expect(page.getByText(NOT_SIGNED_IN, { exact: true })).toBeVisible();
      await expectSignedOut(page);
      // Anyone can write a link, so its words aren't shown.
      await expect(page.locator("body")).not.toContainText("555 0100");
      expect(await sessionCookies(context)).toEqual([]);
    });
  }
});

test("ACC-1 a link back works once, only in the browser that asked, and never leads to another site", async ({
  page,
  context,
  newPerson,
}) => {
  const [google, account] = await Promise.all([goToGoogle(page), newAccount("Marlowe")]);
  const link = await returnFromGoogle(google, account);
  const [stranger, later] = await Promise.all([newPerson(), newPerson()]);
  // As if the same browser opens the link a second time, after signing out.
  await later.context().addCookies(await context.cookies());

  // Someone could send others their own link, to have them use the wrong account.
  await stranger.goto(link);
  await expect(stranger.getByText(NOT_SIGNED_IN, { exact: true })).toBeVisible();
  await expectSignedOut(stranger);

  const back = await context.newPage();
  const visited: string[] = [];
  back.on("request", (request) => {
    if (request.isNavigationRequest()) visited.push(new URL(request.url()).origin);
  });
  const elsewhere = "https%3A%2F%2Fevil.example%2F";
  const names = ["next", "redirect_to", "redirectTo", "redirect", "returnTo", "return_to", "url"];
  await back.goto(link + names.map((name) => `&${name}=${elsewhere}`).join(""));
  await expectSignedIn(back, "Marlowe");
  expect(new URL(back.url()).pathname).toBe("/account");
  // They may come across a link like that again, for example by pressing Back.
  for (const again of [
    link,
    `${accountsSite}/account/callback?code=wrong-code`,
    `${accountsSite}/account/callback?error=access_denied`,
  ]) {
    await back.goto(again);
    await expectSignedIn(back, "Marlowe");
    await expect(back.getByText(NOT_SIGNED_IN)).toHaveCount(0);
  }
  expect(new Set(visited)).toEqual(new Set([accountsSite]));

  await later.goto(link);
  expect(new URL(later.url()).pathname).toBe("/account");
  await expect(later.getByText(NOT_SIGNED_IN, { exact: true })).toBeVisible();
  await expectSignedOut(later);
});
